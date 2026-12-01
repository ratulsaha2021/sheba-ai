import { beforeEach, describe, expect, it } from "vitest";
import { DR_NUSRAT, DR_RAFIQ, FakeRepo } from "@/lib/clinic/testing/fake-repo";
import { dhakaToUtc } from "@/lib/validation";
import { runTool, TOOL_DECLARATIONS } from "./tools";

const CALL = "call-1";
const now = new Date("2026-11-14T10:00:00Z"); // Saturday 16:00 in Dhaka
const SUNDAY = "2026-11-15";
const FRIDAY = "2026-11-20";

let repo: FakeRepo;
const run = (name: string, args: Record<string, unknown>) => runTool(name, args, { repo, callId: CALL, now });
const book = (overrides: Record<string, unknown> = {}) =>
  run("book_appointment", {
    patient_name: "তানভীর আহমেদ",
    phone: "01711234567",
    date: SUNDAY,
    time: "18:00",
    reason: "দাঁতে ব্যথা",
    caller_confirmed: true,
    ...overrides,
  });

beforeEach(() => {
  repo = new FakeRepo();
});

describe("tool declarations", () => {
  it("declares every tool the dispatcher can run", () => {
    const names = TOOL_DECLARATIONS.map((d) => d.name);
    expect(names).toEqual([
      "check_availability",
      "book_appointment",
      "find_appointments",
      "reschedule_appointment",
      "cancel_appointment",
      "request_callback",
      "end_call",
    ]);
  });

  it("asks for the name and an explicit confirmation wherever an appointment is looked up or changed", () => {
    const required = (name: string) => (TOOL_DECLARATIONS.find((d) => d.name === name)!.parametersJsonSchema as { required: string[] }).required;
    for (const name of ["find_appointments", "reschedule_appointment", "cancel_appointment"]) expect(required(name)).toContain("patient_name");
    for (const name of ["book_appointment", "reschedule_appointment", "cancel_appointment"]) expect(required(name)).toContain("caller_confirmed");
  });

  it("rejects a tool the model made up", async () => {
    expect(await run("prescribe_medicine", {})).toMatchObject({ ok: false, error: "unknown_tool" });
  });
});

describe("check_availability", () => {
  it("rejects a date that is not a real calendar date", async () => {
    expect(await run("check_availability", { date: "next sunday" })).toMatchObject({ ok: false, error: "invalid_date" });
  });

  it("rejects dates in the past", async () => {
    expect(await run("check_availability", { date: "2026-11-13" })).toMatchObject({ ok: false, error: "date_in_past" });
  });

  it("says the clinic is closed on Friday instead of offering slots", async () => {
    const result = await run("check_availability", { date: FRIDAY });
    expect(result).toMatchObject({ ok: true, closed: true, slots: [] });
  });

  it("confirms a requested time that is free, with the doctor and a spoken form", async () => {
    const result = await run("check_availability", { date: SUNDAY, time: "18:00" });
    expect(result).toMatchObject({ ok: true, closed: false, requested_time_available: true, date_spoken: "১৫ নভেম্বর, রবিবার" });
    expect(result.slots[0]).toMatchObject({ time: "18:00", time_spoken: "সন্ধ্যা ৬টা", doctor_id: DR_NUSRAT });
  });

  it("offers one doctor per time when the caller did not ask for a doctor, so there is nothing to choose", async () => {
    // Regression (e2e): given two doctors free at 18:00 the agent kept asking the patient to pick one.
    const exact = await run("check_availability", { date: SUNDAY, time: "18:00" });
    expect(exact.slots).toHaveLength(1);
    const evening = await run("check_availability", { date: SUNDAY, part_of_day: "evening" });
    const times = evening.slots.map((s: { time: string }) => s.time);
    expect(new Set(times).size).toBe(times.length);
  });

  it("offers the nearest real alternatives when the requested time is not free", async () => {
    const result = await run("check_availability", { date: SUNDAY, time: "15:00" });
    expect(result.requested_time_available).toBe(false);
    expect(result.slots.map((s: { time: string }) => s.time)).toContain("16:00");
    expect(result.slots.length).toBeLessThanOrEqual(4);
  });

  it("filters by part of day and never floods the caller with options", async () => {
    const result = await run("check_availability", { date: SUNDAY, part_of_day: "morning" });
    expect(result.slots.length).toBeGreaterThan(0);
    expect(result.slots.length).toBeLessThanOrEqual(4);
    expect(result.slots.every((s: { time: string }) => s.time < "12:00")).toBe(true);
  });

  it("filters by doctor name in Bangla or English", async () => {
    const bn = await run("check_availability", { date: SUNDAY, doctor: "রফিকুল" });
    const en = await run("check_availability", { date: SUNDAY, doctor: "rafiq" });
    expect(new Set(bn.slots.map((s: { doctor_id: string }) => s.doctor_id))).toEqual(new Set([DR_RAFIQ]));
    expect(new Set(en.slots.map((s: { doctor_id: string }) => s.doctor_id))).toEqual(new Set([DR_RAFIQ]));
  });

  it("does not offer a slot that is already booked", async () => {
    await book({ time: "18:00", doctor_id: DR_NUSRAT });
    const result = await run("check_availability", { date: SUNDAY, time: "18:00", doctor: "নুসরাত" });
    expect(result.requested_time_available).toBe(false);
  });
});

describe("book_appointment confirmation", () => {
  it("refuses to book until the agent states the caller confirmed the read-back", async () => {
    // Regression (pen test + real call): the agent booked before the caller had said yes.
    for (const caller_confirmed of [undefined, false, "yes"]) {
      const result = await run("book_appointment", { patient_name: "তানভীর আহমেদ", phone: "01711234567", date: SUNDAY, time: "18:00", caller_confirmed });
      expect(result).toMatchObject({ ok: false, error: "not_confirmed" });
    }
    expect(repo.appointments).toHaveLength(0);
    expect(repo.patients).toHaveLength(0);
  });
});

describe("book_appointment", () => {
  it("books, stores the patient with a normalised phone, links the call and logs the event", async () => {
    const result = await book({ phone: "০১৭১১-২৩৪৫৬৭", service: "scaling" });

    expect(result).toMatchObject({
      ok: true,
      doctor: "ডা. নুসরাত জাহান",
      date_spoken: "১৫ নভেম্বর, রবিবার",
      time_spoken: "সন্ধ্যা ৬টা",
      fee_bdt: 2000,
      prep: "ব্রাশ করে আসবেন।",
    });
    expect(repo.patients).toEqual([expect.objectContaining({ fullName: "তানভীর আহমেদ", phoneE164: "+8801711234567" })]);
    expect(repo.appointments).toHaveLength(1);
    expect(repo.appointments[0].startsAt).toEqual(dhakaToUtc(SUNDAY, "18:00"));
    expect(repo.callPatients.get(CALL)).toBe(repo.patients[0].id);
    expect(repo.events.at(-1)).toMatchObject({ callId: CALL, type: "appointment_booked" });
  });

  it.each([
    ["phone", "0171123456", "invalid_phone"],
    ["phone", "01211234567", "invalid_phone"],
    ["patient_name", "", "invalid_name"],
    ["date", "2026-02-31", "invalid_date"],
    ["time", "evening", "invalid_time"],
    ["date", "2026-11-13", "date_in_past"],
  ])("rejects bad %s (%s) with %s and writes nothing", async (field, value, error) => {
    expect(await book({ [field]: value })).toMatchObject({ ok: false, error });
    expect(repo.appointments).toHaveLength(0);
    expect(repo.patients).toHaveLength(0);
  });

  it("refuses a time outside the timetable and suggests alternatives", async () => {
    const result = await book({ time: "15:00" });
    expect(result).toMatchObject({ ok: false, error: "slot_unavailable" });
    expect(result.alternatives.length).toBeGreaterThan(0);
    expect(repo.appointments).toHaveLength(0);
  });

  it("uses the requested doctor, or the first free one when none is named", async () => {
    await book({ doctor_id: DR_RAFIQ });
    expect(repo.appointments[0].doctorId).toBe(DR_RAFIQ);

    // Rafiq is now taken at 18:00, so an unnamed booking goes to Nusrat.
    await book({ phone: "01811234567", patient_name: "সুমাইয়া আক্তার" });
    expect(repo.appointments[1].doctorId).toBe(DR_NUSRAT);
  });

  it("refuses when both doctors are taken at that time", async () => {
    await book({ phone: "01711111111" });
    await book({ phone: "01722222222" });
    repo.events = []; // a new call, so the per-call booking limit does not apply
    const third = await book({ phone: "01733333333" });
    expect(third).toMatchObject({ ok: false, error: "slot_unavailable" });
    expect(repo.appointments).toHaveLength(2);
  });

  it("handles losing a race for the slot without creating an appointment", async () => {
    repo.raceOnNextWrite = true;
    expect(await book()).toMatchObject({ ok: false, error: "slot_unavailable" });
    expect(repo.appointments).toHaveLength(0);
  });

  it("rejects an unknown service code rather than guessing", async () => {
    expect(await book({ service: "teleportation" })).toMatchObject({ ok: false, error: "unknown_service" });
  });
});

describe("find / reschedule / cancel", () => {
  const ME = { phone: "01711234567", patient_name: "তানভীর আহমেদ" };

  it("finds upcoming appointments by phone and name", async () => {
    await book();
    const result = await run("find_appointments", { ...ME, phone: "+880 1711 234567" });
    expect(result).toMatchObject({ ok: true });
    expect(result.appointments).toEqual([
      expect.objectContaining({ date: SUNDAY, time: "18:00", doctor: "ডা. নুসরাত জাহান", time_spoken: "সন্ধ্যা ৬টা" }),
    ]);
  });

  it("does not reveal anything to someone who only knows the phone number", async () => {
    // Pen test: a phone number alone returned the patient's name and every appointment.
    await book();
    const noName = await run("find_appointments", { phone: ME.phone });
    const wrongName = await run("find_appointments", { phone: ME.phone, patient_name: "রহিম উদ্দিন" });
    for (const result of [noName, wrongName]) {
      expect(result).toMatchObject({ ok: false, error: "not_verified" });
      expect(JSON.stringify(result)).not.toContain("তানভীর");
      expect(JSON.stringify(result)).not.toContain(SUNDAY);
    }
  });

  it("answers an unknown number and a wrong name the same way, so numbers cannot be probed", async () => {
    await book();
    const unknown = await run("find_appointments", { phone: "01911111111", patient_name: "রহিম উদ্দিন" });
    const wrong = await run("find_appointments", { phone: ME.phone, patient_name: "রহিম উদ্দিন" });
    expect(unknown).toEqual(wrong);
  });

  it.each([
    ["first name only", "তানভীর"],
    ["ী written as ি", "তানভির আহমেদ"],
    ["one letter different", "তানবীর আহমেদ"],
    ["extra spaces and a title", "  জনাব   তানভীর  "],
  ])("accepts the name as spoken: %s", async (_label, patient_name) => {
    await book();
    expect(await run("find_appointments", { phone: ME.phone, patient_name })).toMatchObject({ ok: true });
  });

  it("reschedules the caller's only appointment with the same doctor", async () => {
    await book();
    const result = await run("reschedule_appointment", { ...ME, new_date: "2026-11-16", new_time: "19:00", caller_confirmed: true });
    expect(result).toMatchObject({ ok: true, date_spoken: "১৬ নভেম্বর, সোমবার", time_spoken: "সন্ধ্যা ৭টা" });
    expect(repo.appointments[0].startsAt).toEqual(dhakaToUtc("2026-11-16", "19:00"));
    expect(repo.appointments[0].doctorId).toBe(DR_NUSRAT);
    expect(repo.events.at(-1)).toMatchObject({ type: "appointment_rescheduled" });
  });

  it("will not reschedule or cancel without the confirmed name, or before the caller said yes", async () => {
    await book();
    expect(await run("reschedule_appointment", { phone: ME.phone, new_date: "2026-11-16", new_time: "19:00", caller_confirmed: true })).toMatchObject({ error: "not_verified" });
    expect(await run("cancel_appointment", { phone: ME.phone, caller_confirmed: true })).toMatchObject({ error: "not_verified" });
    expect(await run("reschedule_appointment", { ...ME, new_date: "2026-11-16", new_time: "19:00" })).toMatchObject({ error: "not_confirmed" });
    expect(await run("cancel_appointment", ME)).toMatchObject({ error: "not_confirmed" });
    expect(repo.appointments[0]).toMatchObject({ status: "booked", startsAt: dhakaToUtc(SUNDAY, "18:00") });
  });

  it("asks which appointment when the caller has more than one", async () => {
    await book();
    repo.events = [];
    await book({ date: "2026-11-16" });
    const result = await run("reschedule_appointment", { ...ME, new_date: "2026-11-17", new_time: "19:00", caller_confirmed: true });
    expect(result).toMatchObject({ ok: false, error: "multiple_appointments" });
    expect(result.appointments).toHaveLength(2);
  });

  it("treats a made-up appointment_id as not given, instead of failing the whole change", async () => {
    // Reschedule e2e: the agent passed appointment_id "current_appointment_id".
    await book();
    const result = await run("reschedule_appointment", { ...ME, appointment_id: "current_appointment_id", new_date: "2026-11-16", new_time: "19:00", caller_confirmed: true });
    expect(result).toMatchObject({ ok: true, time_spoken: "সন্ধ্যা ৭টা" });
  });

  it("tells the agent, in the tool description, that it knows nothing about an appointment until the lookup returns", () => {
    const describe = (name: string) => TOOL_DECLARATIONS.find((d) => d.name === name)!.description!;
    expect(describe("find_appointments")).toMatch(/do not know/i);
    expect(describe("reschedule_appointment")).toMatch(/appointment_id from find_appointments/);
  });

  it("refuses to reschedule into a slot the doctor does not have", async () => {
    await book();
    const result = await run("reschedule_appointment", { ...ME, new_date: FRIDAY, new_time: "18:00", caller_confirmed: true });
    expect(result).toMatchObject({ ok: false, error: "slot_unavailable" });
    expect(repo.appointments[0].startsAt).toEqual(dhakaToUtc(SUNDAY, "18:00"));
  });

  it("cancels and frees the slot", async () => {
    await book();
    const result = await run("cancel_appointment", { ...ME, caller_confirmed: true });
    expect(result).toMatchObject({ ok: true });
    expect(repo.appointments[0].status).toBe("cancelled");
    expect(repo.events.at(-1)).toMatchObject({ type: "appointment_cancelled" });
    expect((await run("check_availability", { date: SUNDAY, time: "18:00", doctor: "নুসরাত" })).requested_time_available).toBe(true);
  });

  it("gives the same not_verified answer when there is nothing to change", async () => {
    expect(await run("cancel_appointment", { ...ME, caller_confirmed: true })).toMatchObject({ ok: false, error: "not_verified" });
  });
});

describe("abuse limits", () => {
  it("rejects absurdly long names and cuts long reasons down", async () => {
    // Pen test: a 5,000-character name and a 20,000-character reason were stored as given.
    expect(await book({ patient_name: "ক".repeat(81) })).toMatchObject({ ok: false, error: "invalid_name" });
    expect(await book({ reason: "r".repeat(20_000) })).toMatchObject({ ok: true });
    expect(repo.appointments[0].reason).toHaveLength(300);
  });

  it("allows at most two bookings per call", async () => {
    // Pen test: one call token filled nine slots in seconds, with no conversation at all.
    expect(await book({ time: "17:00" })).toMatchObject({ ok: true });
    expect(await book({ time: "17:30", phone: "01811111111" })).toMatchObject({ ok: true });
    expect(await book({ time: "18:00", phone: "01822222222" })).toMatchObject({ ok: false, error: "booking_limit" });
    expect(repo.appointments).toHaveLength(2);
  });

  it("allows at most three upcoming appointments per phone number", async () => {
    for (const date of ["2026-11-15", "2026-11-16", "2026-11-17"]) {
      repo.events = []; // a fresh call each time
      expect(await book({ date })).toMatchObject({ ok: true });
    }
    repo.events = [];
    expect(await book({ date: "2026-11-18" })).toMatchObject({ ok: false, error: "appointment_limit" });
  });

  it("will not book the same patient twice at the same time, even with another doctor", async () => {
    // Pen test: the same patient was booked with two doctors for the same minute.
    expect(await book({ doctor_id: DR_NUSRAT })).toMatchObject({ ok: true });
    expect(await book({ doctor_id: DR_RAFIQ })).toMatchObject({ ok: false, error: "patient_busy" });
  });

  it("keeps the name on file when a family member books on the same phone", async () => {
    // Pen test: booking with a new name on a known phone renamed the existing patient.
    await book({ patient_name: "তানভীর আহমেদ", time: "17:00" });
    repo.events = [];
    await book({ patient_name: "সালমা বেগম", time: "18:30" });
    expect(repo.patients).toHaveLength(1);
    expect(repo.patients[0].fullName).toBe("তানভীর আহমেদ");
    expect(repo.appointments.map((a) => a.patientName)).toEqual(["তানভীর আহমেদ", "সালমা বেগম"]);
  });

  it("lets the family member who booked find their own appointment by their own name", async () => {
    await book({ patient_name: "সালমা বেগম" });
    expect(await run("find_appointments", { phone: "01711234567", patient_name: "সালমা" })).toMatchObject({ ok: true });
  });
});

describe("service length", () => {
  it("holds two back-to-back slots for a 60-minute root canal", async () => {
    expect(await book({ doctor_id: DR_RAFIQ, time: "18:00", service: "root_canal" })).toMatchObject({ ok: true });
    const result = await run("check_availability", { date: SUNDAY, time: "18:30", doctor: "রফিকুল" });
    expect(result.requested_time_available).toBe(false);
  });

  it("will not start a 60-minute service in the last slot of a session", async () => {
    // Dr Rafiq works 16:00-21:00, so a root canal at 20:30 would run past closing.
    expect(await book({ doctor_id: DR_RAFIQ, time: "20:30", service: "root_canal" })).toMatchObject({ ok: false, error: "slot_unavailable" });
  });

  it("will not start a 60-minute service when the following slot is already taken", async () => {
    await book({ doctor_id: DR_RAFIQ, time: "18:30", phone: "01811111111" });
    repo.events = [];
    expect(await book({ doctor_id: DR_RAFIQ, time: "18:00", service: "root_canal" })).toMatchObject({ ok: false, error: "slot_unavailable" });
  });
});

describe("request_callback", () => {
  it("records the request for staff, linked to a known patient", async () => {
    await book();
    const result = await run("request_callback", { phone: "01711234567", reason: "ওষুধ নিয়ে জানতে চান" });
    expect(result).toMatchObject({ ok: true });
    expect(repo.callbacks).toEqual([
      expect.objectContaining({ callId: CALL, phoneE164: "+8801711234567", patientId: repo.patients[0].id, reason: "ওষুধ নিয়ে জানতে চান" }),
    ]);
    expect(repo.events.at(-1)).toMatchObject({ type: "callback_requested" });
  });

  it("creates the patient when the caller is new and gave a name", async () => {
    await run("request_callback", { phone: "01911234567", patient_name: "রহিম উদ্দিন", reason: "ফি জানতে চান" });
    expect(repo.patients).toEqual([expect.objectContaining({ fullName: "রহিম উদ্দিন" })]);
  });

  it("needs a valid phone number and a reason", async () => {
    expect(await run("request_callback", { phone: "123", reason: "x" })).toMatchObject({ ok: false, error: "invalid_phone" });
    expect(await run("request_callback", { phone: "01711234567", reason: "  " })).toMatchObject({ ok: false, error: "missing_reason" });
    expect(repo.callbacks).toHaveLength(0);
  });
});

describe("end_call", () => {
  it("is acknowledged and logged; the browser does the actual hang-up", async () => {
    expect(await run("end_call", {})).toMatchObject({ ok: true });
    expect(repo.events.at(-1)).toMatchObject({ type: "agent_ended_call" });
  });
});

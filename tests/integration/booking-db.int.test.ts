/**
 * Integration: the agent tools against the real Supabase database (schema, constraints, seed).
 * Uses a reserved test number and dates ~8 weeks out, and deletes everything it created.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SupabaseRepo } from "@/lib/clinic/supabase-repo";
import { DEMO_CLINIC_ID, supabaseAdmin } from "@/lib/supabase/admin";
import { dhakaParts } from "@/lib/validation";
import { runTool } from "@/lib/voice/tools";

const TEST_PHONES = ["01999000001", "01999000002"];
const TEST_E164 = TEST_PHONES.map((p) => `+88${p}`);

let db: SupabaseClient;
let repo: SupabaseRepo;
let callId: string;
const now = new Date();

/** A Sunday 8+ weeks from now, so the test never touches slots a demo caller might want. */
function farSunday(): string {
  const d = new Date(now.getTime() + 56 * 86_400_000);
  while (dhakaParts(d).weekday !== 0) d.setTime(d.getTime() + 86_400_000);
  return dhakaParts(d).date;
}
const DATE = farSunday();

async function cleanup() {
  // Appointments and callbacks cascade from patients; events cascade from the call.
  await db.from("patients").delete().in("phone_e164", TEST_E164);
  await db.from("callbacks").delete().in("phone_e164", TEST_E164);
  if (callId) await db.from("calls").delete().eq("id", callId);
}

beforeAll(async () => {
  process.loadEnvFile(".env.local");
  db = supabaseAdmin();
  repo = new SupabaseRepo(db, DEMO_CLINIC_ID);
  await db.from("patients").delete().in("phone_e164", TEST_E164);
  const { data, error } = await db.from("calls").insert({ clinic_id: DEMO_CLINIC_ID, voice_model: "integration-test" }).select("id").single();
  if (error) throw error;
  callId = data.id;
});

afterAll(cleanup);

const run = (name: string, args: Record<string, unknown>) => runTool(name, args, { repo, callId, now });

describe("booking tools against Supabase", () => {
  it("loads the seeded clinic", async () => {
    const context = await repo.getContext();
    expect(context.clinic.nameBn).toBe("ঢাকা ডেন্টাল কেয়ার");
    expect(context.doctors).toHaveLength(3);
    expect(context.services.map((s) => s.code)).toContain("scaling");
    expect(context.clinic.openingHours["5"]).toBeNull();
  });

  it("offers real slots from the seeded timetable", async () => {
    const result = await run("check_availability", { date: DATE, time: "18:00" });
    expect(result).toMatchObject({ ok: true, closed: false, requested_time_available: true });
  });

  it("books, links the call to the patient, and writes the audit event", async () => {
    const result = await run("book_appointment", {
      patient_name: "টেস্ট রোগী এক",
      phone: "০১৯৯৯০০০০০১",
      date: DATE,
      time: "18:00",
      doctor_id: "22222222-2222-4222-8222-222222222201",
      service: "scaling",
      reason: "integration test",
      caller_confirmed: true,
    });
    expect(result).toMatchObject({ ok: true, doctor: "ডা. নুসরাত জাহান", fee_bdt: 2000 });

    const { data: call } = await db.from("calls").select("patient_id, patients(full_name, phone_e164)").eq("id", callId).single();
    expect(call?.patients).toMatchObject({ full_name: "টেস্ট রোগী এক", phone_e164: TEST_E164[0] });
    const { data: events } = await db.from("call_events").select("type").eq("call_id", callId);
    expect(events?.map((e) => e.type)).toContain("appointment_booked");
  });

  it("lets the database refuse a double booking of the same doctor and time", async () => {
    const patient = await repo.findOrCreatePatient({ fullName: "টেস্ট রোগী দুই", phoneE164: TEST_E164[1] });
    const taken = (await repo.listBookedSlots(new Date(now.getTime()), new Date(now.getTime() + 120 * 86_400_000))).find(
      (s) => s.doctorId === "22222222-2222-4222-8222-222222222201" && dhakaParts(s.startsAt).date === DATE,
    )!;
    const second = await repo.createAppointment({
      patientId: patient.id,
      patientName: "টেস্ট রোগী দুই",
      doctorId: taken.doctorId,
      serviceId: null,
      callId,
      startsAt: taken.startsAt,
      durationMin: 30,
      reason: null,
    });
    expect(second).toEqual({ ok: false, reason: "slot_taken" });
  });

  it("no longer offers the booked slot for that doctor", async () => {
    const result = await run("check_availability", { date: DATE, time: "18:00", doctor: "নুসরাত" });
    expect(result.requested_time_available).toBe(false);
  });

  it("finds, reschedules and cancels through the same number", async () => {
    const me = { phone: TEST_PHONES[0], patient_name: "টেস্ট রোগী এক" };
    expect(await run("find_appointments", { phone: TEST_PHONES[0] })).toMatchObject({ ok: false, error: "not_verified" });
    const found = await run("find_appointments", me);
    expect(found.appointments).toHaveLength(1);

    const moved = await run("reschedule_appointment", { ...me, new_date: DATE, new_time: "19:30", caller_confirmed: true });
    expect(moved).toMatchObject({ ok: true, time: "19:30" });

    const cancelled = await run("cancel_appointment", { ...me, caller_confirmed: true });
    expect(cancelled).toMatchObject({ ok: true });
    expect(await run("find_appointments", me)).toMatchObject({ ok: false, error: "not_verified" });
  });

  it("records a callback request", async () => {
    const result = await run("request_callback", { phone: TEST_PHONES[0], reason: "integration test callback" });
    expect(result).toMatchObject({ ok: true });
    const { data } = await db.from("callbacks").select("reason, status").eq("id", result.callback_id).single();
    expect(data).toEqual({ reason: "integration test callback", status: "open" });
  });

  it("rejects a malformed phone at the database as a second line of defence", async () => {
    const { error } = await db.from("patients").insert({ clinic_id: DEMO_CLINIC_ID, full_name: "x y", phone_e164: "+880123" });
    expect(error?.code).toBe("23514");
  });
});

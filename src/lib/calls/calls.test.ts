import { describe, expect, it } from "vitest";
import { buildExtraction, type LlmExtraction } from "./extraction";
import { deriveCallResult } from "./status";
import { signCallToken, verifyCallToken } from "./token";

describe("call token", () => {
  const secret = "test-secret";
  const callId = "0b0e7a52-7a0f-4d0b-9a47-0d2f4a1c9e11";

  it("verifies a token it signed for that call", () => {
    expect(verifyCallToken(callId, signCallToken(callId, secret), secret)).toBe(true);
  });

  it("rejects a token for another call, a tampered token, or a wrong secret", () => {
    const token = signCallToken(callId, secret);
    expect(verifyCallToken("another-call", token, secret)).toBe(false);
    expect(verifyCallToken(callId, `${token.slice(0, -1)}0`, secret)).toBe(false);
    expect(verifyCallToken(callId, token, "other-secret")).toBe(false);
    expect(verifyCallToken(callId, "", secret)).toBe(false);
    expect(verifyCallToken(callId, null, secret)).toBe(false);
  });
});

describe("deriveCallResult", () => {
  const base = { events: [] as string[], callerTurns: 4, endReason: "caller_hangup", resolved: false };

  it.each([
    [["appointment_booked"], "booked", "booked"],
    [["appointment_rescheduled"], "booked", "rescheduled"],
    [["appointment_cancelled"], "enquiry", "cancelled"],
    [["callback_requested"], "follow_up_needed", "callback_needed"],
    // A callback always wins: staff still have something to do.
    [["appointment_booked", "callback_requested"], "follow_up_needed", "callback_needed"],
    // Booked then cancelled in the same call leaves no appointment.
    [["appointment_booked", "appointment_cancelled"], "enquiry", "cancelled"],
  ])("events %j -> %s / %s", (events, status, outcome) => {
    expect(deriveCallResult({ ...base, events })).toEqual({ status, outcome });
  });

  it("is an enquiry when nothing was written but the caller got what they needed", () => {
    expect(deriveCallResult({ ...base, resolved: true })).toEqual({ status: "enquiry", outcome: "info_given" });
  });

  it("is incomplete when the caller left without an outcome or never spoke", () => {
    expect(deriveCallResult(base)).toEqual({ status: "incomplete", outcome: "none" });
    expect(deriveCallResult({ ...base, callerTurns: 0, resolved: true })).toEqual({ status: "incomplete", outcome: "none" });
  });

  it("is failed when the call broke before anything was achieved", () => {
    expect(deriveCallResult({ ...base, endReason: "error" })).toEqual({ status: "failed", outcome: "none" });
  });

  it("keeps a booking even if the line dropped afterwards", () => {
    expect(deriveCallResult({ ...base, events: ["appointment_booked"], endReason: "error" })).toEqual({
      status: "booked",
      outcome: "booked",
    });
  });
});

describe("buildExtraction", () => {
  const now = new Date("2026-11-14T10:00:00Z");
  const llm: LlmExtraction = {
    patient_name: "তানভীর আহমেদ",
    patient_name_en: "Tanvir Ahmed",
    phone_as_heard: "০১৭১১ ২৩৪৫৬৭",
    reason_for_visit: "দাঁতে ব্যথা",
    reason_for_visit_en: "Toothache",
    preferred_date: "2026-11-15",
    preferred_time: "18:00",
    intent: "book",
    resolved: true,
    summary_bn: "রবিবার সন্ধ্যা ৬টায় অ্যাপয়েন্টমেন্ট।",
    summary_en: "Appointment on Sunday at 6pm.",
    notes: null,
    turns_en: [],
    turns_bn: [],
  };

  it("normalises what the model heard and records that each field passed validation", () => {
    const result = buildExtraction({ llm, now });
    expect(result).toMatchObject({
      patient_name: "তানভীর আহমেদ",
      patient_name_en: "Tanvir Ahmed",
      phone_raw: "০১৭১১ ২৩৪৫৬৭",
      phone_e164: "+8801711234567",
      reason_for_visit: "দাঁতে ব্যথা",
      preferred_date: "2026-11-15",
      preferred_time: "18:00",
      preferred_datetime: "2026-11-15T12:00:00.000Z",
    });
    expect(result.validation).toEqual({
      name: { ok: true, source: "transcript" },
      phone: { ok: true, source: "transcript" },
      preferred_datetime: { ok: true, source: "transcript" },
    });
  });

  it("keeps a bad phone as heard but never stores it as a valid number", () => {
    const result = buildExtraction({ llm: { ...llm, phone_as_heard: "০১৭১১ ২৩৪৫" }, now });
    expect(result.phone_raw).toBe("০১৭১১ ২৩৪৫");
    expect(result.phone_e164).toBeNull();
    expect(result.validation.phone).toEqual({ ok: false, source: "transcript", reason: "too_short" });
  });

  it("flags an impossible or missing date instead of inventing one", () => {
    const bad = buildExtraction({ llm: { ...llm, preferred_date: "2026-02-31" }, now });
    expect(bad.preferred_datetime).toBeNull();
    expect(bad.validation.preferred_datetime).toMatchObject({ ok: false, reason: "bad_date" });

    const missing = buildExtraction({ llm: { ...llm, preferred_date: null, preferred_time: null }, now });
    expect(missing.validation.preferred_datetime).toMatchObject({ ok: false, reason: "missing" });
  });

  it("keeps a date with no time as a date only", () => {
    const result = buildExtraction({ llm: { ...llm, preferred_time: null }, now });
    expect(result).toMatchObject({ preferred_date: "2026-11-15", preferred_time: null, preferred_datetime: null });
    expect(result.validation.preferred_datetime).toMatchObject({ ok: true });
  });

  it("prefers facts the tools already validated over what the transcript model heard", () => {
    const result = buildExtraction({
      llm: { ...llm, patient_name: "তানবির আহমদ", phone_as_heard: "0171123", preferred_time: "17:00" },
      now,
      patient: { fullName: "তানভীর আহমেদ", phoneE164: "+8801711234567" },
      booked: { date: "2026-11-15", time: "18:00", doctorId: "doc-1" },
    });
    expect(result).toMatchObject({
      patient_name: "তানভীর আহমেদ",
      phone_e164: "+8801711234567",
      preferred_time: "18:00",
      doctor_id: "doc-1",
    });
    expect(result.validation.phone).toEqual({ ok: true, source: "tool" });
    expect(result.validation.name).toEqual({ ok: true, source: "tool" });
    expect(result.validation.preferred_datetime).toEqual({ ok: true, source: "tool" });
  });

  it("still produces a row when the language model was unavailable", () => {
    const result = buildExtraction({ llm: null, now, patient: { fullName: "তানভীর আহমেদ", phoneE164: "+8801711234567" } });
    expect(result).toMatchObject({ patient_name: "তানভীর আহমেদ", phone_e164: "+8801711234567", reason_for_visit: null });
    expect(result.validation.name).toEqual({ ok: true, source: "tool" });
  });
});

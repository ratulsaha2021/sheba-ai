import { dhakaParts, dhakaToUtc, normalizeBdPhone, normalizeName, toAsciiDigits } from "@/lib/validation";

/** What the post-call model returns. It only reads the transcript; it never decides validity. */
export interface LlmExtraction {
  patient_name: string | null;
  patient_name_en: string | null;
  phone_as_heard: string | null;
  reason_for_visit: string | null;
  reason_for_visit_en: string | null;
  preferred_date: string | null;
  preferred_time: string | null;
  intent: "book" | "reschedule" | "cancel" | "enquiry" | "other";
  resolved: boolean;
  summary_bn: string;
  summary_en: string;
  notes: string | null;
  /** English translation of each transcript turn, in order. */
  turns_en: string[];
  /** Each turn as actually spoken, re-transcribed from the recording. Empty when there was no audio. */
  turns_bn: string[];
  /** Which model produced this (set by the caller, not by the model). */
  model?: string;
}

export const EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    patient_name: { type: ["string", "null"], description: "Patient's name as spoken, in Bangla script if spoken in Bangla." },
    patient_name_en: { type: ["string", "null"], description: "The same name romanised the usual Bangladeshi way, e.g. Tanvir Ahmed." },
    phone_as_heard: { type: ["string", "null"], description: "Phone number exactly as the caller gave it and the agent confirmed. Digits only." },
    reason_for_visit: { type: ["string", "null"], description: "Reason for the visit or call, in Bangla, short." },
    reason_for_visit_en: { type: ["string", "null"] },
    preferred_date: { type: ["string", "null"], description: "Date the caller wanted, YYYY-MM-DD, resolved against the call date. Null if none." },
    preferred_time: { type: ["string", "null"], description: "Time the caller wanted, 24h HH:MM. Null if none." },
    intent: { type: "string", enum: ["book", "reschedule", "cancel", "enquiry", "other"] },
    resolved: { type: "boolean", description: "True if the caller got what they called for before the call ended." },
    summary_bn: { type: "string", description: "One or two sentences in Bangla for clinic staff." },
    summary_en: { type: "string", description: "The same summary in English." },
    notes: { type: ["string", "null"], description: "Anything staff should know that is not captured above. Null if nothing." },
    turns_en: { type: "array", items: { type: "string" }, description: "English translation of each transcript turn, same order and count." },
    turns_bn: { type: "array", items: { type: "string" }, description: "Each transcript turn as actually spoken in the audio, same order and count. Empty array if no audio was provided." },
  },
  required: ["patient_name", "phone_as_heard", "reason_for_visit", "preferred_date", "preferred_time", "intent", "resolved", "summary_bn", "summary_en", "turns_en", "turns_bn"],
} as const;

type FieldCheck = { ok: boolean; source: "tool" | "transcript"; reason?: string };

export interface ExtractionRow {
  patient_name: string | null;
  patient_name_en: string | null;
  phone_raw: string | null;
  phone_e164: string | null;
  reason_for_visit: string | null;
  preferred_date: string | null;
  preferred_time: string | null;
  preferred_datetime: string | null;
  doctor_id: string | null;
  notes: string | null;
  validation: { name: FieldCheck; phone: FieldCheck; preferred_datetime: FieldCheck };
  model?: string | null;
}

/**
 * Turns the model's reading of the transcript into the stored extraction row.
 * Two rules: facts already validated by a tool during the call win over the transcript, and
 * anything taken from the transcript is re-validated here and stored with its pass/fail flag.
 */
export function buildExtraction(input: {
  llm: LlmExtraction | null;
  now: Date;
  patient?: { fullName: string; phoneE164: string } | null;
  booked?: { date: string; time: string; doctorId: string } | null;
}): ExtractionRow {
  const { llm, patient, booked } = input;

  let name: FieldCheck;
  let patientName: string | null;
  if (patient) {
    patientName = patient.fullName;
    name = { ok: true, source: "tool" };
  } else {
    const checked = normalizeName(llm?.patient_name);
    patientName = checked.ok ? checked.name : null;
    name = checked.ok ? { ok: true, source: "transcript" } : { ok: false, source: "transcript", reason: checked.reason };
  }

  let phone: FieldCheck;
  let phoneE164: string | null;
  if (patient) {
    phoneE164 = patient.phoneE164;
    phone = { ok: true, source: "tool" };
  } else {
    const checked = normalizeBdPhone(llm?.phone_as_heard);
    phoneE164 = checked.ok ? checked.e164 : null;
    phone = checked.ok ? { ok: true, source: "transcript" } : { ok: false, source: "transcript", reason: checked.reason };
  }

  let preferredDate: string | null = null;
  let preferredTime: string | null = null;
  let preferredDatetime: string | null = null;
  let when: FieldCheck;
  if (booked) {
    preferredDate = booked.date;
    preferredTime = booked.time;
    preferredDatetime = dhakaToUtc(booked.date, booked.time)?.toISOString() ?? null;
    when = { ok: true, source: "tool" };
  } else if (!llm?.preferred_date) {
    when = { ok: false, source: "transcript", reason: "missing" };
  } else {
    const date = toAsciiDigits(llm.preferred_date.trim());
    if (!dhakaToUtc(date, "00:00")) {
      when = { ok: false, source: "transcript", reason: "bad_date" };
    } else if (!llm.preferred_time) {
      preferredDate = date;
      when = { ok: true, source: "transcript" };
    } else {
      // Only the shape is checked: a call reviewed later may legitimately refer to a past slot.
      const startsAt = dhakaToUtc(date, llm.preferred_time);
      preferredDate = date;
      if (startsAt) {
        preferredTime = dhakaParts(startsAt).time;
        preferredDatetime = startsAt.toISOString();
        when = { ok: true, source: "transcript" };
      } else {
        when = { ok: false, source: "transcript", reason: "bad_time" };
      }
    }
  }

  return {
    patient_name: patientName,
    patient_name_en: llm?.patient_name_en?.trim() || null,
    phone_raw: llm?.phone_as_heard?.trim() || null,
    phone_e164: phoneE164,
    reason_for_visit: llm?.reason_for_visit?.trim() || null,
    preferred_date: preferredDate,
    preferred_time: preferredTime,
    preferred_datetime: preferredDatetime,
    doctor_id: booked?.doctorId ?? null,
    notes: llm?.notes?.trim() || null,
    validation: { name, phone, preferred_datetime: when },
  };
}

import type { FunctionDeclaration } from "@google/genai";
import { canStartService, nearestSlots, openSlotsForDate, partOfDay } from "@/lib/clinic/availability";
import type { ClinicRepo } from "@/lib/clinic/repo";
import { spokenDateBn, spokenTimeBn } from "@/lib/clinic/speak";
import type { Appointment, ClinicContext, Doctor, OpenSlot, PartOfDay, Patient } from "@/lib/clinic/types";
import { dhakaParts, dhakaToUtc, namesMatch, normalizeBdPhone, normalizeName, toAsciiDigits } from "@/lib/validation";

/**
 * The agent's tools. Every fact the agent states about slots, bookings or fees comes back from one
 * of these, and every write is validated here first - the model is never trusted to have captured
 * a phone number or a date correctly.
 */

export interface ToolContext {
  repo: ClinicRepo;
  callId: string;
  now: Date;
}

/** JSON sent back to the model. `say` is a hint, in Bangla, for how to phrase a failure. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- free-form JSON payload for the model
export type ToolResult = { ok: boolean; error?: string; say?: string; [key: string]: any };

const MAX_OPTIONS = 4;
const MAX_DAYS_AHEAD = 90;
const DAY_MS = 86_400_000;

const DATE_FIELD = { type: "string", description: "Calendar date in Bangladesh as YYYY-MM-DD. Resolve words like কাল / আগামী রবিবার yourself from today's date." };
const TIME_FIELD = { type: "string", description: "24-hour time HH:MM in Bangladesh time, e.g. 18:30 for সন্ধ্যা সাড়ে ৬টা." };
const NAME_FIELD = { type: "string", description: "Name the appointment was booked under, as the caller said it, in Bangla script if spoken in Bangla." };
const CONFIRMED_FIELD = {
  type: "boolean",
  description: "true only if, in the turn before this one, you read back what will be done and the caller then said yes. Otherwise false.",
};
const PHONE_FIELD = { type: "string", description: "Caller's mobile number exactly as confirmed, digits only, e.g. 01711234567." };

export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "check_availability",
    description:
      "Look up real free appointment slots for a date. Always call this before offering or confirming any time. Never invent a slot.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        date: DATE_FIELD,
        time: { ...TIME_FIELD, description: `${TIME_FIELD.description} Give this when the caller asked for a specific time.` },
        part_of_day: { type: "string", enum: ["morning", "afternoon", "evening"], description: "Use when the caller only said সকাল / দুপুর-বিকেল / সন্ধ্যা." },
        doctor: { type: "string", description: "Doctor name if the caller asked for a particular doctor." },
      },
      required: ["date"],
    },
  },
  {
    name: "book_appointment",
    description:
      "Create the appointment. Call only after you have read the name, phone number, date and time back to the caller and they said yes.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        patient_name: { type: "string", description: "Patient's full name as the caller said it, in Bangla script if they spoke Bangla." },
        phone: PHONE_FIELD,
        date: DATE_FIELD,
        time: TIME_FIELD,
        doctor_id: { type: "string", description: "doctor_id from check_availability, when a specific doctor was chosen." },
        service: { type: "string", description: "Service code from the clinic's service list, if it is clear which one applies." },
        reason: { type: "string", description: "Why the patient is coming, in the caller's words." },
        caller_confirmed: {
          type: "boolean",
          description: "true only if, in the turn before this one, you read back name, phone, date, time and doctor and the caller then said yes. Otherwise false.",
        },
      },
      required: ["patient_name", "phone", "date", "time", "caller_confirmed"],
    },
  },
  {
    name: "find_appointments",
    description:
      "Look up the caller's upcoming appointments. You do not know whether the caller has an appointment, or its date, time or doctor, until this returns - never say you found one or describe one before calling it. Call it as soon as you have the phone number and the name the appointment was booked under; it returns nothing unless both match.",
    parametersJsonSchema: { type: "object", properties: { phone: PHONE_FIELD, patient_name: NAME_FIELD }, required: ["phone", "patient_name"] },
  },
  {
    name: "reschedule_appointment",
    description:
      "Move an existing appointment to a new date and time with the same doctor, after the caller said yes to the new time. Call find_appointments first; pass the appointment_id from find_appointments when the caller has more than one.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        phone: PHONE_FIELD,
        patient_name: NAME_FIELD,
        appointment_id: { type: "string", description: "Needed only when the caller has more than one upcoming appointment." },
        new_date: DATE_FIELD,
        new_time: TIME_FIELD,
        caller_confirmed: CONFIRMED_FIELD,
      },
      required: ["phone", "patient_name", "new_date", "new_time", "caller_confirmed"],
    },
  },
  {
    name: "cancel_appointment",
    description:
      "Cancel an existing appointment after the caller said yes to cancelling it. Call find_appointments first; pass the appointment_id from find_appointments when the caller has more than one.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        phone: PHONE_FIELD,
        patient_name: NAME_FIELD,
        appointment_id: { type: "string", description: "Needed only when the caller has more than one upcoming appointment." },
        caller_confirmed: CONFIRMED_FIELD,
      },
      required: ["phone", "patient_name", "caller_confirmed"],
    },
  },
  {
    name: "request_callback",
    description:
      "Record that a human at the clinic must call this person back. Use for medical questions, complaints, anything you cannot answer, or when the caller asks for a person.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        phone: PHONE_FIELD,
        patient_name: { type: "string", description: "Caller's name if known." },
        reason: { type: "string", description: "What the staff member needs to know or do, in one or two sentences." },
      },
      required: ["phone", "reason"],
    },
  },
  {
    name: "end_call",
    description: "Hang up. Call this only after you have said goodbye and the caller has nothing else to ask.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
];

const fail = (error: string, say: string, extra: Record<string, unknown> = {}): ToolResult => ({ ok: false, error, say, ...extra });
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const INVALID_PHONE = () =>
  fail("invalid_phone", "নম্বরটা ঠিক মনে হচ্ছে না। বাংলাদেশি মোবাইল নম্বর ০১ দিয়ে শুরু, মোট ১১ সংখ্যা। আবার একটা একটা করে জেনে নাও।");

/** Validates a requested calendar date against today's Dhaka date. */
function checkDate(raw: unknown, now: Date): { date: string } | ToolResult {
  const date = toAsciiDigits(text(raw));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !dhakaToUtc(date, "00:00")) {
    return fail("invalid_date", "তারিখটা বোঝা যায়নি। কলারকে আবার জিজ্ঞেস করো এবং YYYY-MM-DD আকারে পাঠাও।");
  }
  const today = dhakaParts(now).date;
  if (date < today) return fail("date_in_past", "এই তারিখ পার হয়ে গেছে। সামনের কোন দিন সুবিধা জিজ্ঞেস করো।");
  if (dhakaToUtc(date, "00:00")!.getTime() - now.getTime() > MAX_DAYS_AHEAD * DAY_MS) {
    return fail("date_too_far", "এত পরের তারিখে এখন বুকিং নেওয়া যায় না। তিন মাসের ভেতরে কোনো দিন জিজ্ঞেস করো।");
  }
  return { date };
}

function checkTime(raw: unknown, date: string, now: Date): { time: string } | ToolResult {
  const startsAt = dhakaToUtc(date, text(raw));
  if (!startsAt) return fail("invalid_time", "সময়টা বোঝা যায়নি। আবার জিজ্ঞেস করো এবং ২৪ ঘণ্টার HH:MM আকারে পাঠাও।");
  if (startsAt.getTime() <= now.getTime()) return fail("time_in_past", "এই সময় পার হয়ে গেছে। পরের কোনো সময় জিজ্ঞেস করো।");
  return { time: dhakaParts(startsAt).time };
}

const isFailure = (value: object): value is ToolResult => "ok" in value;

function findDoctor(context: ClinicContext, hint: string): Doctor | undefined {
  const clean = (s: string) => s.toLowerCase().replace(/ডা\.?|ডাক্তার|dr\.?|doctor/g, "").replace(/\s+/g, " ").trim();
  const wanted = clean(hint);
  if (!wanted) return undefined;
  return context.doctors.find((d) => d.id === hint || clean(d.nameBn).includes(wanted) || clean(d.nameEn).includes(wanted));
}

async function openSlots(ctx: ToolContext, date: string, doctorId?: string, ignoreAppointmentId?: string): Promise<OpenSlot[]> {
  const dayStart = dhakaToUtc(date, "00:00")!;
  const [schedules, booked] = await Promise.all([
    ctx.repo.listSchedules(),
    // From 2 hours before midnight, so a long booking that started the evening before still counts.
    ctx.repo.listBookedSlots(new Date(dayStart.getTime() - 2 * 3_600_000), new Date(dayStart.getTime() + DAY_MS)),
  ]);
  const relevant = ignoreAppointmentId ? booked.filter((b) => b.appointmentId !== ignoreAppointmentId) : booked;
  return openSlotsForDate({ schedules, booked: relevant, date, now: ctx.now, doctorId });
}

const describeSlot = (slot: OpenSlot, context: ClinicContext) => ({
  date: slot.date,
  time: slot.time,
  time_spoken: spokenTimeBn(slot.time),
  doctor_id: slot.doctorId,
  doctor: context.doctors.find((d) => d.id === slot.doctorId)?.nameBn ?? "",
});

/** A few options spread across the day, one per distinct time, rather than the first N. */
function spread(slots: OpenSlot[], limit: number): OpenSlot[] {
  const byTime = [...new Map(slots.map((s) => [s.time, s])).values()];
  if (byTime.length <= limit) return byTime;
  const step = (byTime.length - 1) / (limit - 1);
  return Array.from({ length: limit }, (_, i) => byTime[Math.round(i * step)]);
}

function describeAppointment(appointment: Appointment, context: ClinicContext) {
  const { date, time } = dhakaParts(appointment.startsAt);
  return {
    appointment_id: appointment.id,
    date,
    time,
    date_spoken: spokenDateBn(date),
    time_spoken: spokenTimeBn(time),
    doctor: context.doctors.find((d) => d.id === appointment.doctorId)?.nameBn ?? "",
  };
}

async function checkAvailability(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const checked = checkDate(args.date, ctx.now);
  if (isFailure(checked)) return checked;
  const { date } = checked;
  const context = await ctx.repo.getContext();

  let doctor: Doctor | undefined;
  if (text(args.doctor)) {
    doctor = findDoctor(context, text(args.doctor));
    if (!doctor) {
      return fail("unknown_doctor", "এই নামে কোনো ডাক্তার নেই। আমাদের ডাক্তারদের নাম বলে জিজ্ঞেস করো কাকে দেখাতে চান।", {
        doctors: context.doctors.map((d) => d.nameBn),
      });
    }
  }

  const base = { ok: true, date, date_spoken: spokenDateBn(date) };
  const weekday = dhakaParts(dhakaToUtc(date, "12:00")!).weekday;
  if (!context.clinic.openingHours[String(weekday)]) {
    return { ...base, closed: true, slots: [], say: "এই দিন ক্লিনিক বন্ধ থাকে। অন্য কোন দিন সুবিধা জিজ্ঞেস করো।" };
  }

  let slots = await openSlots(ctx, date, doctor?.id);
  // Unless the caller asked for a doctor, offer one doctor per time (the first free one). Given a
  // choice of doctors the agent passes the choice on to the patient, who has no basis to make it.
  if (!doctor) slots = slots.filter((slot, i) => slots.findIndex((other) => other.time === slot.time) === i);
  const wantedPart = text(args.part_of_day) as PartOfDay | "";
  if (wantedPart) slots = slots.filter((s) => partOfDay(s.time) === wantedPart);

  if (text(args.time)) {
    const time = dhakaToUtc(date, text(args.time)) ? dhakaParts(dhakaToUtc(date, text(args.time))!).time : null;
    if (!time) return fail("invalid_time", "সময়টা বোঝা যায়নি। আবার জিজ্ঞেস করো এবং ২৪ ঘণ্টার HH:MM আকারে পাঠাও।");
    const exact = slots.filter((s) => s.time === time);
    if (exact.length) {
      return {
        ...base,
        closed: false,
        requested_time_available: true,
        slots: exact.map((s) => describeSlot(s, context)),
        ...(doctor ? {} : { say: "সময়টা খালি আছে। এই ডাক্তারের কাছেই বুক হবে, নামটা জানিয়ে দাও; ডাক্তার বেছে নিতে বলবে না।" }),
      };
    }
    return {
      ...base,
      closed: false,
      requested_time_available: false,
      slots: nearestSlots(slots, time, MAX_OPTIONS).map((s) => describeSlot(s, context)),
      say: "চাওয়া সময়টা খালি নেই। কাছাকাছি এই সময়গুলো থেকে একটা বেছে নিতে বলো।",
    };
  }

  const options = spread(slots, MAX_OPTIONS).map((s) => describeSlot(s, context));
  return {
    ...base,
    closed: false,
    slots: options,
    ...(options.length ? {} : { say: "এই দিনে কোনো সময় খালি নেই। অন্য দিন জিজ্ঞেস করো।" }),
  };
}

const MAX_REASON_CHARS = 300;
/** One call can make at most this many bookings (a caller booking for themselves and one relative). */
const MAX_BOOKINGS_PER_CALL = 2;
/** One phone number can hold at most this many upcoming appointments. */
const MAX_UPCOMING_PER_PHONE = 3;

const NOT_CONFIRMED = () =>
  fail("not_confirmed", "এখনো কিছু করা হয়নি। কী করা হবে তা পড়ে শোনাও, কলার হ্যাঁ বললে caller_confirmed: true দিয়ে আবার ডাকো।");

async function bookAppointment(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  // The server cannot hear the caller, but making the agent assert the confirmation explicitly
  // stops the commonest failure: booking in the same breath as reading the details back.
  if (args.caller_confirmed !== true) return NOT_CONFIRMED();
  const name = normalizeName(text(args.patient_name));
  if (!name.ok) return fail("invalid_name", "রোগীর নামটা পাওয়া যায়নি। নামটা আবার জেনে নাও।");
  const phone = normalizeBdPhone(text(args.phone));
  if (!phone.ok) return INVALID_PHONE();
  const checkedDate = checkDate(args.date, ctx.now);
  if (isFailure(checkedDate)) return checkedDate;
  const checkedTime = checkTime(args.time, checkedDate.date, ctx.now);
  if (isFailure(checkedTime)) return checkedTime;
  const { date } = checkedDate;
  const { time } = checkedTime;

  if ((await ctx.repo.countEvents(ctx.callId, "appointment_booked")) >= MAX_BOOKINGS_PER_CALL) {
    return fail("booking_limit", "এক কলে এর বেশি বুকিং নেওয়া যায় না। প্রয়োজনে request_callback ডাকো, ক্লিনিক থেকে বাকিটা ঠিক করে দেবে।");
  }

  const context = await ctx.repo.getContext();
  const serviceCode = text(args.service);
  const service = serviceCode ? context.services.find((s) => s.code === serviceCode) : undefined;
  if (serviceCode && !service) {
    return fail("unknown_service", "এই সেবাটা তালিকায় নেই। service ছাড়া আবার বুক করো, কারণটা reason-এ লিখে দাও।", {
      services: context.services.map((s) => s.code),
    });
  }
  const doctorHint = text(args.doctor_id);
  const doctor = doctorHint ? findDoctor(context, doctorHint) : undefined;
  if (doctorHint && !doctor) {
    return fail("unknown_doctor", "ডাক্তার মেলেনি। check_availability থেকে পাওয়া doctor_id ব্যবহার করো।");
  }

  const durationMin = service?.durationMin ?? 30;
  const daySlots = await openSlots(ctx, date, doctor?.id);
  const startable = daySlots.filter((s) => canStartService(daySlots, s, durationMin));
  const unavailable = () =>
    fail("slot_unavailable", "এই সময়টা আর খালি নেই। কাছাকাছি এই সময়গুলো বলে একটা বেছে নিতে বলো।", {
      alternatives: nearestSlots(startable.filter((s) => s.time !== time), time, MAX_OPTIONS - 1).map((s) => describeSlot(s, context)),
    });

  const slot = startable.find((s) => s.time === time);
  if (!slot) return unavailable();

  // Limits per phone number, checked before anything is written.
  const existing = await ctx.repo.findPatientByPhone(phone.e164);
  if (existing) {
    const upcoming = await ctx.repo.listUpcomingAppointments(existing.id, ctx.now);
    if (upcoming.some((a) => a.startsAt.getTime() === slot.startsAt.getTime())) {
      return fail("patient_busy", "এই নম্বরে ঠিক এই সময়ে আরেকটা অ্যাপয়েন্টমেন্ট আছে। অন্য সময় জিজ্ঞেস করো।");
    }
    if (upcoming.length >= MAX_UPCOMING_PER_PHONE) {
      return fail("appointment_limit", "এই নম্বরে আগে থেকেই কয়েকটা অ্যাপয়েন্টমেন্ট আছে। নতুন বুকিংয়ের জন্য request_callback ডাকো।");
    }
  }

  const patient = existing ?? (await ctx.repo.findOrCreatePatient({ fullName: name.name, phoneE164: phone.e164 }));
  const created = await ctx.repo.createAppointment({
    patientId: patient.id,
    patientName: name.name,
    doctorId: slot.doctorId,
    serviceId: service?.id ?? null,
    callId: ctx.callId,
    startsAt: slot.startsAt,
    durationMin,
    reason: text(args.reason).slice(0, MAX_REASON_CHARS) || null,
  });
  if (!created.ok) return unavailable();

  await ctx.repo.linkCallToPatient(ctx.callId, patient.id);
  await ctx.repo.logEvent(ctx.callId, "appointment_booked", {
    appointment_id: created.appointment.id,
    patient_id: patient.id,
    doctor_id: slot.doctorId,
    date,
    time,
  });

  return {
    ok: true,
    appointment_id: created.appointment.id,
    patient_name: name.name,
    phone: phone.national,
    ...describeSlot(slot, context),
    date_spoken: spokenDateBn(date),
    ...(service ? { service: service.nameBn, fee_bdt: service.feeBdt, prep: service.prepBn, duration_min: service.durationMin } : {}),
  };
}

/**
 * The caller's upcoming appointments, but only those booked under the name they gave.
 *
 * A phone number alone is not proof of identity. Unknown numbers and wrong names get the same
 * answer, so the tool cannot be used to find out whether a number is a patient.
 */
async function verifiedAppointments(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ patient: Patient; appointments: Appointment[]; context: ClinicContext } | ToolResult> {
  const phone = normalizeBdPhone(text(args.phone));
  if (!phone.ok) return INVALID_PHONE();
  const notVerified = fail(
    "not_verified",
    "এই নম্বর আর নামে সামনের কোনো অ্যাপয়েন্টমেন্ট পাওয়া যায়নি। কার নামে বুক করা হয়েছিল তা জিজ্ঞেস করে আবার দেখো; না মিললে request_callback ডাকো।",
  );
  const spoken = text(args.patient_name);
  if (!spoken) return notVerified;
  const patient = await ctx.repo.findPatientByPhone(phone.e164);
  if (!patient) return notVerified;
  const upcoming = await ctx.repo.listUpcomingAppointments(patient.id, ctx.now);
  const mine = upcoming.filter((a) => namesMatch(a.patientName ?? patient.fullName, spoken));
  if (mine.length === 0) return notVerified;
  return { patient, appointments: mine, context: await ctx.repo.getContext() };
}

async function findAppointments(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const found = await verifiedAppointments(args, ctx);
  if (isFailure(found)) return found;
  return { ok: true, appointments: found.appointments.map((a) => describeAppointment(a, found.context)) };
}

/** The one appointment a reschedule/cancel refers to, or why it cannot be identified. */
async function resolveAppointment(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<{ patient: Patient; appointment: Appointment; context: ClinicContext } | ToolResult> {
  const found = await verifiedAppointments(args, ctx);
  if (isFailure(found)) return found;
  const { patient, appointments, context } = found;
  const wantedId = text(args.appointment_id);
  // An id the model invented (or misremembered) counts as no id at all.
  const byId = wantedId ? appointments.find((a) => a.id === wantedId) : undefined;
  const appointment = byId ?? (appointments.length === 1 ? appointments[0] : undefined);
  if (!appointment) {
    return fail("multiple_appointments", "একাধিক অ্যাপয়েন্টমেন্ট আছে। কোনটা, তা জিজ্ঞেস করে appointment_id সহ আবার ডাকো।", {
      appointments: appointments.map((a) => describeAppointment(a, context)),
    });
  }
  return { patient, appointment, context };
}

async function rescheduleAppointment(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const checkedDate = checkDate(args.new_date, ctx.now);
  if (isFailure(checkedDate)) return checkedDate;
  const checkedTime = checkTime(args.new_time, checkedDate.date, ctx.now);
  if (isFailure(checkedTime)) return checkedTime;
  const resolved = await resolveAppointment(args, ctx);
  if (isFailure(resolved)) return resolved;
  if (args.caller_confirmed !== true) return NOT_CONFIRMED();
  const { patient, appointment, context } = resolved;
  const { date } = checkedDate;
  const { time } = checkedTime;

  // The appointment's own slot must not count against moving it a little.
  const others = await openSlots(ctx, date, appointment.doctorId, appointment.id);
  const startable = others.filter((s) => canStartService(others, s, appointment.durationMin));
  const unavailable = () =>
    fail("slot_unavailable", "নতুন সময়টা খালি নেই। কাছাকাছি এই সময়গুলো বলে একটা বেছে নিতে বলো।", {
      alternatives: nearestSlots(startable.filter((s) => s.time !== time), time, MAX_OPTIONS - 1).map((s) => describeSlot(s, context)),
    });
  const slot = startable.find((s) => s.time === time);
  if (!slot) return unavailable();
  const moved = await ctx.repo.moveAppointment(appointment.id, slot.startsAt);
  if (!moved.ok) return unavailable();

  await ctx.repo.linkCallToPatient(ctx.callId, patient.id);
  await ctx.repo.logEvent(ctx.callId, "appointment_rescheduled", {
    appointment_id: appointment.id,
    patient_id: patient.id,
    doctor_id: appointment.doctorId,
    from: appointment.startsAt.toISOString(),
    date,
    time,
  });
  return { ok: true, ...describeAppointment({ ...appointment, startsAt: slot.startsAt }, context) };
}

async function cancelAppointment(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const resolved = await resolveAppointment(args, ctx);
  if (isFailure(resolved)) return resolved;
  if (args.caller_confirmed !== true) return NOT_CONFIRMED();
  const { patient, appointment, context } = resolved;
  await ctx.repo.cancelAppointment(appointment.id);
  await ctx.repo.linkCallToPatient(ctx.callId, patient.id);
  await ctx.repo.logEvent(ctx.callId, "appointment_cancelled", { appointment_id: appointment.id, patient_id: patient.id });
  return { ok: true, cancelled: describeAppointment(appointment, context) };
}

async function requestCallback(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const phone = normalizeBdPhone(text(args.phone));
  if (!phone.ok) return INVALID_PHONE();
  const reason = text(args.reason).slice(0, MAX_REASON_CHARS);
  if (!reason) return fail("missing_reason", "কী বিষয়ে কলব্যাক দরকার সেটা জেনে নিয়ে reason-এ লিখে দাও।");
  if ((await ctx.repo.countEvents(ctx.callId, "callback_requested")) >= MAX_BOOKINGS_PER_CALL) {
    return fail("callback_limit", "কলব্যাকের অনুরোধ আগেই নেওয়া হয়েছে। কলারকে জানিয়ে দাও ক্লিনিক থেকে ফোন করা হবে।");
  }

  let patient = await ctx.repo.findPatientByPhone(phone.e164);
  const name = normalizeName(text(args.patient_name));
  if (!patient && name.ok) patient = await ctx.repo.findOrCreatePatient({ fullName: name.name, phoneE164: phone.e164 });

  const callback = await ctx.repo.createCallback({ callId: ctx.callId, patientId: patient?.id ?? null, phoneE164: phone.e164, reason });
  if (patient) await ctx.repo.linkCallToPatient(ctx.callId, patient.id);
  await ctx.repo.logEvent(ctx.callId, "callback_requested", { callback_id: callback.id, phone: phone.e164, reason });
  return { ok: true, callback_id: callback.id, phone: phone.national, say: "ক্লিনিক থেকে খোলা থাকার সময়ে এই নম্বরে ফোন করা হবে, সেটা জানিয়ে দাও।" };
}

const HANDLERS: Record<string, (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>> = {
  check_availability: checkAvailability,
  book_appointment: bookAppointment,
  find_appointments: findAppointments,
  reschedule_appointment: rescheduleAppointment,
  cancel_appointment: cancelAppointment,
  request_callback: requestCallback,
  end_call: async (_args, ctx) => {
    await ctx.repo.logEvent(ctx.callId, "agent_ended_call", {});
    return { ok: true };
  },
};

export async function runTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const handler = HANDLERS[name];
  if (!handler) return fail("unknown_tool", "এই কাজটা করা যায় না। প্রয়োজনে কলব্যাকের ব্যবস্থা করো।");
  return handler(args ?? {}, ctx);
}

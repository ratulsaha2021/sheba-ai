import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type { ClinicRepo, SlotWrite } from "./repo";
import type { Appointment, ClinicContext, Patient, Schedule } from "./types";

const UNIQUE_VIOLATION = "23505";

function must<T>(result: { data: T; error: PostgrestError | null }, what: string): NonNullable<T> {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data as NonNullable<T>;
}

type AppointmentRow = {
  id: string;
  patient_id: string;
  patient_name: string | null;
  duration_min: number;
  doctor_id: string;
  service_id: string | null;
  starts_at: string;
  status: Appointment["status"];
  reason: string | null;
};

const toAppointment = (row: AppointmentRow): Appointment => ({
  id: row.id,
  patientId: row.patient_id,
  patientName: row.patient_name,
  durationMin: row.duration_min,
  doctorId: row.doctor_id,
  serviceId: row.service_id,
  startsAt: new Date(row.starts_at),
  status: row.status,
  reason: row.reason,
});

const APPOINTMENT_COLUMNS = "id, patient_id, patient_name, duration_min, doctor_id, service_id, starts_at, status, reason";
const hhmm = (time: string) => time.slice(0, 5);

/** ClinicRepo backed by Supabase Postgres. */
export class SupabaseRepo implements ClinicRepo {
  private context?: ClinicContext;

  constructor(
    private readonly db: SupabaseClient,
    private readonly clinicId: string,
  ) {}

  async getContext(): Promise<ClinicContext> {
    if (this.context) return this.context;
    const [clinic, doctors, services, faqs] = await Promise.all([
      this.db.from("clinics").select("*").eq("id", this.clinicId).single(),
      this.db.from("doctors").select("*").eq("clinic_id", this.clinicId).eq("active", true).order("name_en"),
      this.db.from("services").select("*").eq("clinic_id", this.clinicId).order("fee_bdt"),
      this.db.from("faqs").select("*").eq("clinic_id", this.clinicId),
    ]);
    const c = must(clinic, "load clinic");
    this.context = {
      clinic: {
        id: c.id,
        nameBn: c.name_bn,
        nameEn: c.name_en,
        phone: c.phone,
        addressBn: c.address_bn,
        directionsBn: c.directions_bn,
        openingHours: c.opening_hours,
      },
      doctors: must(doctors, "load doctors").map((d) => ({
        id: d.id,
        nameBn: d.name_bn,
        nameEn: d.name_en,
        specialtyBn: d.specialty_bn,
      })),
      services: must(services, "load services").map((s) => ({
        id: s.id,
        code: s.code,
        nameBn: s.name_bn,
        nameEn: s.name_en,
        feeBdt: s.fee_bdt,
        durationMin: s.duration_min,
        prepBn: s.prep_bn,
      })),
      faqs: must(faqs, "load faqs").map((f) => ({ topic: f.topic, questionBn: f.question_bn, answerBn: f.answer_bn })),
    };
    return this.context;
  }

  async listSchedules(): Promise<Schedule[]> {
    const rows = must(
      await this.db
        .from("doctor_schedules")
        .select("doctor_id, weekday, start_time, end_time, slot_minutes, doctors!inner(clinic_id, active)")
        .eq("doctors.clinic_id", this.clinicId)
        .eq("doctors.active", true),
      "load schedules",
    );
    return rows.map((r) => ({
      doctorId: r.doctor_id,
      weekday: r.weekday,
      startTime: hhmm(r.start_time),
      endTime: hhmm(r.end_time),
      slotMinutes: r.slot_minutes,
    }));
  }

  async listBookedSlots(from: Date, to: Date) {
    const rows = must(
      await this.db
        .from("appointments")
        .select("id, doctor_id, starts_at, duration_min")
        .eq("clinic_id", this.clinicId)
        .eq("status", "booked")
        .gte("starts_at", from.toISOString())
        .lt("starts_at", to.toISOString()),
      "load booked slots",
    );
    return rows.map((r) => ({ appointmentId: r.id, doctorId: r.doctor_id, startsAt: new Date(r.starts_at), durationMin: r.duration_min }));
  }

  /** Inserts the patient only if the phone is new; an existing name is never overwritten. */
  async findOrCreatePatient(input: { fullName: string; phoneE164: string }): Promise<Patient> {
    const existing = await this.findPatientByPhone(input.phoneE164);
    if (existing) return existing;
    const { error } = await this.db
      .from("patients")
      .upsert({ clinic_id: this.clinicId, full_name: input.fullName, phone_e164: input.phoneE164 }, { onConflict: "clinic_id,phone_e164", ignoreDuplicates: true });
    if (error) throw new Error(`save patient: ${error.message}`);
    const created = await this.findPatientByPhone(input.phoneE164);
    if (!created) throw new Error("save patient: row not found after insert");
    return created;
  }

  async findPatientByPhone(phoneE164: string): Promise<Patient | null> {
    const { data: row, error } = await this.db
      .from("patients")
      .select("id, full_name, phone_e164")
      .eq("clinic_id", this.clinicId)
      .eq("phone_e164", phoneE164)
      .maybeSingle();
    if (error) throw new Error(`find patient: ${error.message}`);
    return row ? { id: row.id, fullName: row.full_name, phoneE164: row.phone_e164 } : null;
  }

  async createAppointment(
    input: Parameters<ClinicRepo["createAppointment"]>[0],
  ): Promise<SlotWrite<{ appointment: Appointment }>> {
    const result = await this.db
      .from("appointments")
      .insert({
        clinic_id: this.clinicId,
        patient_id: input.patientId,
        patient_name: input.patientName,
        doctor_id: input.doctorId,
        service_id: input.serviceId,
        call_id: input.callId,
        starts_at: input.startsAt.toISOString(),
        duration_min: input.durationMin,
        reason: input.reason,
      })
      .select(APPOINTMENT_COLUMNS)
      .single();
    // The partial unique index (doctor_id, starts_at) where status = 'booked' decides races.
    if (result.error?.code === UNIQUE_VIOLATION) return { ok: false, reason: "slot_taken" };
    return { ok: true, appointment: toAppointment(must(result, "create appointment")) };
  }

  async listUpcomingAppointments(patientId: string, now: Date): Promise<Appointment[]> {
    const rows = must(
      await this.db
        .from("appointments")
        .select(APPOINTMENT_COLUMNS)
        .eq("patient_id", patientId)
        .eq("status", "booked")
        .gt("starts_at", now.toISOString())
        .order("starts_at"),
      "load appointments",
    );
    return rows.map(toAppointment);
  }

  async moveAppointment(id: string, startsAt: Date): Promise<SlotWrite> {
    const { error } = await this.db
      .from("appointments")
      .update({ starts_at: startsAt.toISOString(), updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error?.code === UNIQUE_VIOLATION) return { ok: false, reason: "slot_taken" };
    if (error) throw new Error(`move appointment: ${error.message}`);
    return { ok: true };
  }

  async cancelAppointment(id: string): Promise<void> {
    const { error } = await this.db
      .from("appointments")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw new Error(`cancel appointment: ${error.message}`);
  }

  async createCallback(input: Parameters<ClinicRepo["createCallback"]>[0]) {
    const row = must(
      await this.db
        .from("callbacks")
        .insert({
          clinic_id: this.clinicId,
          call_id: input.callId,
          patient_id: input.patientId,
          phone_e164: input.phoneE164,
          reason: input.reason,
        })
        .select("id")
        .single(),
      "create callback",
    );
    return { id: row.id as string };
  }

  async linkCallToPatient(callId: string, patientId: string): Promise<void> {
    const { error } = await this.db.from("calls").update({ patient_id: patientId }).eq("id", callId);
    if (error) throw new Error(`link call: ${error.message}`);
  }

  async countEvents(callId: string, type: string): Promise<number> {
    const { count, error } = await this.db.from("call_events").select("*", { count: "exact", head: true }).eq("call_id", callId).eq("type", type);
    if (error) throw new Error(`count events: ${error.message}`);
    return count ?? 0;
  }

  async logEvent(callId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    const { error } = await this.db.from("call_events").insert({ call_id: callId, type, payload });
    if (error) throw new Error(`log event: ${error.message}`);
  }
}

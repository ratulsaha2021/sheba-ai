import type { Appointment, BookedSlot, ClinicContext, Patient, Schedule } from "./types";

export type SlotWrite<T = object> = ({ ok: true } & T) | { ok: false; reason: "slot_taken" };

/**
 * Everything the booking logic needs from storage. The agent tools depend on this interface, not
 * on Supabase, so they are unit-tested against an in-memory fake and integration-tested against
 * the real database.
 */
export interface ClinicRepo {
  getContext(): Promise<ClinicContext>;
  listSchedules(): Promise<Schedule[]>;
  listBookedSlots(from: Date, to: Date): Promise<BookedSlot[]>;

  /** The patient for this phone, created with this name if new. An existing name is never overwritten. */
  findOrCreatePatient(input: { fullName: string; phoneE164: string }): Promise<Patient>;
  findPatientByPhone(phoneE164: string): Promise<Patient | null>;

  createAppointment(input: {
    patientId: string;
    patientName: string;
    doctorId: string;
    serviceId: string | null;
    callId: string;
    startsAt: Date;
    durationMin: number;
    reason: string | null;
  }): Promise<SlotWrite<{ appointment: Appointment }>>;
  listUpcomingAppointments(patientId: string, now: Date): Promise<Appointment[]>;
  moveAppointment(id: string, startsAt: Date): Promise<SlotWrite>;
  cancelAppointment(id: string): Promise<void>;

  createCallback(input: {
    callId: string;
    patientId: string | null;
    phoneE164: string | null;
    reason: string;
  }): Promise<{ id: string }>;

  linkCallToPatient(callId: string, patientId: string): Promise<void>;
  logEvent(callId: string, type: string, payload: Record<string, unknown>): Promise<void>;
  countEvents(callId: string, type: string): Promise<number>;
}

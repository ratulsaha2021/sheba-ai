/** Domain types shared by the booking logic, the agent tools and the data layer. */

export type OpeningHours = Record<string, { open: string; close: string } | null>;

export interface Clinic {
  id: string;
  nameBn: string;
  nameEn: string;
  phone: string | null;
  addressBn: string | null;
  directionsBn: string | null;
  openingHours: OpeningHours;
}

export interface Doctor {
  id: string;
  nameBn: string;
  nameEn: string;
  specialtyBn: string | null;
}

export interface Service {
  id: string;
  code: string;
  nameBn: string;
  nameEn: string;
  feeBdt: number | null;
  durationMin: number;
  prepBn: string | null;
}

export interface Faq {
  topic: string;
  questionBn: string;
  answerBn: string;
}

/** One block of a doctor's weekly timetable, in Dhaka wall-clock time. */
export interface Schedule {
  doctorId: string;
  weekday: number; // 0 = Sunday
  startTime: string; // "HH:MM"
  endTime: string;
  slotMinutes: number;
}

export interface BookedSlot {
  appointmentId?: string;
  doctorId: string;
  startsAt: Date;
  /** How long the booking holds the doctor; a 60-minute service blocks two 30-minute slots. */
  durationMin: number;
}

export interface OpenSlot {
  doctorId: string;
  date: string; // YYYY-MM-DD (Dhaka)
  time: string; // HH:MM (Dhaka, 24h)
  startsAt: Date;
}

export type PartOfDay = "morning" | "afternoon" | "evening";

export interface Patient {
  id: string;
  fullName: string;
  phoneE164: string;
}

export interface Appointment {
  id: string;
  patientId: string;
  doctorId: string;
  serviceId: string | null;
  startsAt: Date;
  durationMin: number;
  /** The name given for this booking. A shared family phone can carry several. */
  patientName: string | null;
  status: "booked" | "cancelled" | "completed";
  reason: string | null;
}

export interface ClinicContext {
  clinic: Clinic;
  doctors: Doctor[];
  services: Service[];
  faqs: Faq[];
}

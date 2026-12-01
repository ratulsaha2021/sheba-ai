import type { ClinicRepo, SlotWrite } from "../repo";
import type { Appointment, ClinicContext, Patient, Schedule } from "../types";

export const DR_NUSRAT = "doc-nusrat";
export const DR_RAFIQ = "doc-rafiq";

const everyOpenDay = [0, 1, 2, 3, 4, 6]; // closed Friday

export const fakeContext: ClinicContext = {
  clinic: {
    id: "clinic-1",
    nameBn: "ঢাকা ডেন্টাল কেয়ার",
    nameEn: "Dhaka Dental Care",
    phone: "+8801700000000",
    addressBn: "বাড়ি ১২, রোড ৭, ধানমন্ডি, ঢাকা",
    directionsBn: "লেকের পাশের মসজিদের উল্টো দিকে।",
    openingHours: Object.fromEntries(
      [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), d === 5 ? null : { open: "10:00", close: "21:00" }]),
    ),
  },
  doctors: [
    { id: DR_NUSRAT, nameBn: "ডা. নুসরাত জাহান", nameEn: "Dr. Nusrat Jahan", specialtyBn: "জেনারেল ডেন্টিস্ট্রি" },
    { id: DR_RAFIQ, nameBn: "ডা. রফিকুল ইসলাম", nameEn: "Dr. Rafiqul Islam", specialtyBn: "রুট ক্যানাল" },
  ],
  services: [
    { id: "svc-consult", code: "consultation", nameBn: "চেক-আপ", nameEn: "Check-up", feeBdt: 500, durationMin: 30, prepBn: null },
    { id: "svc-scaling", code: "scaling", nameBn: "স্কেলিং", nameEn: "Scaling", feeBdt: 2000, durationMin: 30, prepBn: "ব্রাশ করে আসবেন।" },
    { id: "svc-root-canal", code: "root_canal", nameBn: "রুট ক্যানাল", nameEn: "Root canal", feeBdt: 6000, durationMin: 60, prepBn: null },
  ],
  faqs: [{ topic: "payment", questionBn: "কীভাবে পেমেন্ট?", answerBn: "ক্যাশ, বিকাশ, কার্ড।" }],
};

/** In-memory ClinicRepo for unit tests. Dr Nusrat: 10-14 and 17-21. Dr Rafiq: 16-21. */
export class FakeRepo implements ClinicRepo {
  schedules: Schedule[] = everyOpenDay.flatMap((weekday) => [
    { doctorId: DR_NUSRAT, weekday, startTime: "10:00", endTime: "14:00", slotMinutes: 30 },
    { doctorId: DR_NUSRAT, weekday, startTime: "17:00", endTime: "21:00", slotMinutes: 30 },
    { doctorId: DR_RAFIQ, weekday, startTime: "16:00", endTime: "21:00", slotMinutes: 30 },
  ]);
  patients: Patient[] = [];
  appointments: Appointment[] = [];
  callbacks: { id: string; callId: string; patientId: string | null; phoneE164: string | null; reason: string }[] = [];
  events: { callId: string; type: string; payload: Record<string, unknown> }[] = [];
  callPatients = new Map<string, string>();
  /** Set to simulate another caller taking the slot between the check and the insert. */
  raceOnNextWrite = false;
  private seq = 0;

  async getContext() {
    return fakeContext;
  }
  async listSchedules() {
    return this.schedules;
  }
  async listBookedSlots(from: Date, to: Date) {
    return this.appointments
      .filter((a) => a.status === "booked" && a.startsAt >= from && a.startsAt < to)
      .map((a) => ({ appointmentId: a.id, doctorId: a.doctorId, startsAt: a.startsAt, durationMin: a.durationMin }));
  }
  async findOrCreatePatient(input: { fullName: string; phoneE164: string }) {
    let patient = this.patients.find((p) => p.phoneE164 === input.phoneE164);
    if (!patient) {
      patient = { id: `pat-${++this.seq}`, ...input };
      this.patients.push(patient);
    }
    return patient;
  }
  async findPatientByPhone(phoneE164: string) {
    return this.patients.find((p) => p.phoneE164 === phoneE164) ?? null;
  }
  private taken(doctorId: string, startsAt: Date, exceptId?: string) {
    return this.appointments.some(
      (a) => a.id !== exceptId && a.status === "booked" && a.doctorId === doctorId && a.startsAt.getTime() === startsAt.getTime(),
    );
  }
  async createAppointment(input: Parameters<ClinicRepo["createAppointment"]>[0]): Promise<SlotWrite<{ appointment: Appointment }>> {
    if (this.raceOnNextWrite || this.taken(input.doctorId, input.startsAt)) {
      this.raceOnNextWrite = false;
      return { ok: false, reason: "slot_taken" };
    }
    const appointment: Appointment = {
      id: `apt-${++this.seq}`,
      patientId: input.patientId,
      patientName: input.patientName,
      doctorId: input.doctorId,
      serviceId: input.serviceId,
      startsAt: input.startsAt,
      durationMin: input.durationMin,
      status: "booked",
      reason: input.reason,
    };
    this.appointments.push(appointment);
    return { ok: true, appointment };
  }
  async listUpcomingAppointments(patientId: string, now: Date) {
    return this.appointments
      .filter((a) => a.patientId === patientId && a.status === "booked" && a.startsAt > now)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  }
  async moveAppointment(id: string, startsAt: Date): Promise<SlotWrite> {
    const appointment = this.appointments.find((a) => a.id === id)!;
    if (this.raceOnNextWrite || this.taken(appointment.doctorId, startsAt, id)) {
      this.raceOnNextWrite = false;
      return { ok: false, reason: "slot_taken" };
    }
    appointment.startsAt = startsAt;
    return { ok: true };
  }
  async cancelAppointment(id: string) {
    this.appointments.find((a) => a.id === id)!.status = "cancelled";
  }
  async createCallback(input: Parameters<ClinicRepo["createCallback"]>[0]) {
    const row = { id: `cb-${++this.seq}`, ...input };
    this.callbacks.push(row);
    return { id: row.id };
  }
  async linkCallToPatient(callId: string, patientId: string) {
    this.callPatients.set(callId, patientId);
  }
  async logEvent(callId: string, type: string, payload: Record<string, unknown>) {
    this.events.push({ callId, type, payload });
  }
  async countEvents(callId: string, type: string) {
    return this.events.filter((e) => e.callId === callId && e.type === type).length;
  }
}

import { dhakaParts, dhakaToUtc } from "@/lib/validation";
import type { BookedSlot, OpenSlot, PartOfDay, Schedule } from "./types";

const toMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};
const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * Bookable slots for one Dhaka calendar date: the weekly timetable expanded into slots, minus
 * slots already booked and slots that have already started. Pure, so it is easy to test; the
 * database's unique index is still the final guard against a race between two callers.
 */
export function openSlotsForDate(input: {
  schedules: Schedule[];
  booked: BookedSlot[];
  date: string;
  now: Date;
  doctorId?: string;
}): OpenSlot[] {
  const midnight = dhakaToUtc(input.date, "00:00");
  if (!midnight) return [];
  const weekday = dhakaParts(midnight).weekday;
  // A booking occupies [start, start + duration); any slot overlapping that is taken.
  const busy = input.booked.map((b) => ({ doctorId: b.doctorId, from: b.startsAt.getTime(), to: b.startsAt.getTime() + b.durationMin * 60_000 }));
  const isTaken = (doctorId: string, from: number, to: number) => busy.some((b) => b.doctorId === doctorId && b.from < to && from < b.to);

  const slots: OpenSlot[] = [];
  for (const block of input.schedules) {
    if (block.weekday !== weekday) continue;
    if (input.doctorId && block.doctorId !== input.doctorId) continue;
    const end = toMinutes(block.endTime);
    for (let start = toMinutes(block.startTime); start + block.slotMinutes <= end; start += block.slotMinutes) {
      const time = toTime(start);
      const startsAt = dhakaToUtc(input.date, time)!;
      if (startsAt.getTime() <= input.now.getTime()) continue;
      if (isTaken(block.doctorId, startsAt.getTime(), startsAt.getTime() + block.slotMinutes * 60_000)) continue;
      slots.push({ doctorId: block.doctorId, date: input.date, time, startsAt });
    }
  }
  return slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.doctorId.localeCompare(b.doctorId));
}

/**
 * Whether a service of `durationMin` can start at `slot`: every slot it would cover must be open
 * for the same doctor, back to back. Slots only exist inside timetable blocks, so a long service
 * cannot run past the end of a session.
 */
export function canStartService(open: OpenSlot[], slot: OpenSlot, durationMin: number, slotMinutes = 30): boolean {
  for (let offset = slotMinutes; offset < durationMin; offset += slotMinutes) {
    const at = slot.startsAt.getTime() + offset * 60_000;
    if (!open.some((s) => s.doctorId === slot.doctorId && s.startsAt.getTime() === at)) return false;
  }
  return true;
}

/** সকাল / দুপুর-বিকেল / সন্ধ্যা, as callers use them. */
export function partOfDay(time: string): PartOfDay {
  const minutes = toMinutes(time);
  if (minutes < 12 * 60) return "morning";
  if (minutes < 17 * 60) return "afternoon";
  return "evening";
}

/** The slots closest to a requested time, so the agent can offer real alternatives. */
export function nearestSlots(slots: OpenSlot[], time: string, limit: number): OpenSlot[] {
  const target = toMinutes(time);
  return [...slots]
    .sort((a, b) => {
      const diff = Math.abs(toMinutes(a.time) - target) - Math.abs(toMinutes(b.time) - target);
      return diff || toMinutes(a.time) - toMinutes(b.time);
    })
    .slice(0, limit);
}

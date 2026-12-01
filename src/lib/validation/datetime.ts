import { toAsciiDigits } from "./digits";

/** Bangladesh has a single fixed offset (UTC+6, no DST), so plain arithmetic is exact. */
export const DHAKA_OFFSET_MIN = 6 * 60;
export const DHAKA_TZ = "Asia/Dhaka";
const MAX_DAYS_AHEAD = 90;

export const WEEKDAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS_BN = ["রবিবার", "সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার"] as const;

export type SlotResult =
  | { ok: true; startsAt: Date; date: string; time: string; weekday: number }
  | { ok: false; reason: "bad_date" | "bad_time" | "in_past" | "too_far" };

/** Calendar date (YYYY-MM-DD), wall-clock time and weekday in Dhaka for a given instant. */
export function dhakaParts(at: Date = new Date()) {
  const shifted = new Date(at.getTime() + DHAKA_OFFSET_MIN * 60_000);
  const iso = shifted.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16), weekday: shifted.getUTCDay() };
}

/** Dhaka wall-clock date + time -> UTC instant. Returns null for impossible values (31 Feb, 25:00). */
export function dhakaToUtc(date: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toAsciiDigits(date.trim()));
  const t = /^(\d{1,2}):(\d{2})$/.exec(toAsciiDigits(time.trim()));
  if (!d || !t) return null;
  const [y, mo, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [h, mi] = [Number(t[1]), Number(t[2])];
  if (h > 23 || mi > 59) return null;
  const utc = new Date(Date.UTC(y, mo - 1, day, h, mi) - DHAKA_OFFSET_MIN * 60_000);
  // Round-trip guards against overflow such as 2026-02-31 silently becoming 3 March.
  return dhakaParts(utc).date === `${d[1]}-${d[2]}-${d[3]}` ? utc : null;
}

/**
 * The voice model resolves phrases like "আগামী রবিবার সন্ধ্যা" into a date + time (it is told the
 * current Dhaka date). This checks the result is a real, future, near-term slot before booking.
 */
export function validateSlot(date: string, time: string, now: Date = new Date()): SlotResult {
  const cleanDate = toAsciiDigits(date.trim());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !dhakaToUtc(cleanDate, "00:00")) {
    return { ok: false, reason: "bad_date" };
  }
  const startsAt = dhakaToUtc(cleanDate, time);
  if (!startsAt) return { ok: false, reason: "bad_time" };
  if (startsAt.getTime() <= now.getTime()) return { ok: false, reason: "in_past" };
  if (startsAt.getTime() - now.getTime() > MAX_DAYS_AHEAD * 86_400_000) return { ok: false, reason: "too_far" };
  const parts = dhakaParts(startsAt);
  return { ok: true, startsAt, date: parts.date, time: parts.time, weekday: parts.weekday };
}

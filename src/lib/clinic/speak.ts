import { dhakaParts, dhakaToUtc, toBanglaDigits, WEEKDAYS_BN } from "@/lib/validation";

const MONTHS_BN = [
  "জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন",
  "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর",
];

function period(hour: number): string {
  if (hour < 12) return "সকাল";
  if (hour < 15) return "দুপুর";
  if (hour < 18) return "বিকেল";
  if (hour < 20) return "সন্ধ্যা";
  return "রাত";
}

/**
 * "18:30" -> "সন্ধ্যা সাড়ে ৬টা". Tool results carry this so the agent reads times the way people
 * say them, instead of improvising from a 24-hour string.
 */
export function spokenTimeBn(time: string): string {
  const [hour24, minute] = time.split(":").map(Number);
  const hour12 = (h: number) => ((h + 11) % 12) + 1;
  const h = hour12(hour24);
  const n = (value: number) => toBanglaDigits(String(value));
  const prefix = period(hour24);

  if (minute === 0) return `${prefix} ${n(h)}টা`;
  if (minute === 30) {
    if (h === 1) return `${prefix} দেড়টা`;
    if (h === 2) return `${prefix} আড়াইটা`;
    return `${prefix} সাড়ে ${n(h)}টা`;
  }
  if (minute === 15) return `${prefix} সোয়া ${n(h)}টা`;
  if (minute === 45) return `${prefix} পৌনে ${n(hour12(hour24 + 1))}টা`;
  return `${prefix} ${n(h)}টা ${n(minute)}`;
}

/** "2026-11-15" -> "১৫ নভেম্বর, রবিবার". */
export function spokenDateBn(date: string): string {
  const instant = dhakaToUtc(date, "12:00");
  if (!instant) return date;
  const [, month, day] = date.split("-").map(Number);
  return `${toBanglaDigits(String(day))} ${MONTHS_BN[month - 1]}, ${WEEKDAYS_BN[dhakaParts(instant).weekday]}`;
}

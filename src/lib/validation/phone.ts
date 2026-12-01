import { toAsciiDigits } from "./digits";

export type PhoneResult =
  | { ok: true; national: string; e164: string }
  | { ok: false; reason: "empty" | "too_short" | "too_long" | "bad_prefix"; digits: string };

/** Bangladeshi mobile: 01 + operator digit 3-9 + 8 digits (11 digits national). */
const BD_MOBILE = /^01[3-9]\d{8}$/;

/**
 * Normalises whatever the caller said or the model wrote ("০১৭১১-২৩৪৫৬৭", "+880 1711 234567",
 * "8801711234567") into national (01711234567) and E.164 (+8801711234567) forms.
 */
export function normalizeBdPhone(raw: string | null | undefined): PhoneResult {
  let digits = toAsciiDigits(raw ?? "").replace(/\D/g, "");
  if (!digits) return { ok: false, reason: "empty", digits };

  if (digits.startsWith("00880")) digits = digits.slice(4);
  else if (digits.startsWith("880")) digits = digits.slice(2);
  else if (digits.length === 10 && digits.startsWith("1")) digits = `0${digits}`;

  if (digits.length < 11) return { ok: false, reason: "too_short", digits };
  if (digits.length > 11) return { ok: false, reason: "too_long", digits };
  if (!BD_MOBILE.test(digits)) return { ok: false, reason: "bad_prefix", digits };

  return { ok: true, national: digits, e164: `+88${digits}` };
}

/** Portal display form: 01711-234567. */
export function formatBdPhone(national: string): string {
  return national.length === 11 ? `${national.slice(0, 5)}-${national.slice(5)}` : national;
}

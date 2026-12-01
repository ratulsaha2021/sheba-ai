import { toAsciiDigits } from "./digits";

export const MAX_NAME_CHARS = 80;

export type NameResult =
  | { ok: true; name: string }
  | { ok: false; reason: "empty" | "too_short" | "too_long" | "has_digits" };

/** Light-touch check: names are stored as heard; only values that clearly are not a name are rejected. */
export function normalizeName(raw: string | null | undefined): NameResult {
  const name = (raw ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, reason: "empty" };
  if (/\d/.test(toAsciiDigits(name))) return { ok: false, reason: "has_digits" };
  const length = [...name].length;
  if (length < 2) return { ok: false, reason: "too_short" };
  if (length > MAX_NAME_CHARS) return { ok: false, reason: "too_long" };
  return { ok: true, name };
}

const TITLES = new Set(["জনাব", "মিস্টার", "মিসেস", "বেগম", "ডা", "ডাক্তার", "mr", "mrs", "ms", "dr"]);

/**
 * Bangla names are spelled many ways (তানভীর / তানভির, মেহেদী / মেহদী) and speech-to-text adds its
 * own variations, so names are compared on folded spellings with one letter of tolerance.
 */
function foldTokens(name: string): string[] {
  return name
    .normalize("NFC")
    .toLowerCase()
    .replace(/[ী]/g, "ি")
    .replace(/[ূ]/g, "ু")
    .replace(/[ৈ]/g, "ে")
    .replace(/[্ঁ়]/g, "")
    .replace(/[^\p{L}\p{M}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token && !TITLES.has(token));
}

function withinOneEdit(a: string, b: string): boolean {
  const x = [...a];
  const y = [...b];
  if (Math.abs(x.length - y.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (x.length > y.length) i++;
    else if (y.length > x.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (x.length - i) + (y.length - j) <= 1;
}

/** True when the spoken name plausibly refers to the name on file (any one real name part agrees). */
export function namesMatch(onFile: string | null | undefined, spoken: string | null | undefined): boolean {
  const known = foldTokens(onFile ?? "");
  const heard = foldTokens(spoken ?? "");
  return heard.some((h) => [...h].length >= 3 && known.some((k) => k === h || ([...h].length >= 4 && withinOneEdit(k, h))));
}

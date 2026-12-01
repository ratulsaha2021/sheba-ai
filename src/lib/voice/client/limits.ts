import { TOKEN_SESSION_MS } from "../config";

const WARN_MS = 60_000;
const HANG_UP_EARLY_MS = 5_000;

/**
 * Where a call stands against the voice session's hard limit. In the last minute the widget shows
 * a countdown; just before the limit it hangs up and files the call, instead of letting the
 * provider drop the line mid-sentence.
 */
export function callClock(startedAt: number, now: number): { warn: boolean; hangUp: boolean; secondsLeft: number } {
  const left = TOKEN_SESSION_MS - (now - startedAt);
  return {
    warn: left <= WARN_MS,
    hangUp: left <= HANG_UP_EARLY_MS,
    secondsLeft: Math.max(0, Math.floor(left / 1000)),
  };
}

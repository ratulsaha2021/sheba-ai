export type CallError =
  | "unsupported" // browser has no microphone API (or the page is not on https)
  | "mic_denied"
  | "mic_missing"
  | "mic_busy"
  | "mic_error"
  | "busy" // provider rate limit or all lines in use: try again in a minute
  | "too_many_calls" // this visitor started several calls in a short time
  | "unavailable"
  | "connection_lost";

export function classifyMicError(err: unknown): CallError {
  switch ((err as { name?: string })?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "mic_denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "mic_missing";
    case "NotReadableError":
    case "AbortError":
      return "mic_busy";
    default:
      return "mic_error";
  }
}

export function classifySessionFailure(status: number, code?: string): CallError {
  if (status !== 429) return "unavailable";
  return code === "too_many_calls" ? "too_many_calls" : "busy";
}

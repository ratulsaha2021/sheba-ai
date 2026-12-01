export type CallStatus = "booked" | "enquiry" | "follow_up_needed" | "incomplete" | "failed";
export type CallOutcome = "booked" | "rescheduled" | "cancelled" | "callback_needed" | "info_given" | "none";

/**
 * Status and outcome come from what actually happened (the tool audit trail), not from a model's
 * opinion of the conversation. The only model input is `resolved`, used when nothing was written.
 *
 * status  = what staff should expect: booked / enquiry / follow_up_needed / incomplete / failed
 * outcome = what the call did:        booked / rescheduled / cancelled / callback_needed / info_given / none
 */
export function deriveCallResult(input: {
  events: string[];
  callerTurns: number;
  endReason: string;
  resolved: boolean;
}): { status: CallStatus; outcome: CallOutcome } {
  const has = (type: string) => input.events.includes(type);
  const last = (type: string) => input.events.lastIndexOf(type);

  if (has("callback_requested")) return { status: "follow_up_needed", outcome: "callback_needed" };

  const cancelledAfterBooking = has("appointment_cancelled") && last("appointment_cancelled") > Math.max(last("appointment_booked"), last("appointment_rescheduled"));
  if (cancelledAfterBooking) return { status: "enquiry", outcome: "cancelled" };
  if (has("appointment_booked")) return { status: "booked", outcome: "booked" };
  if (has("appointment_rescheduled")) return { status: "booked", outcome: "rescheduled" };

  if (input.endReason === "error") return { status: "failed", outcome: "none" };
  if (input.callerTurns > 0 && input.resolved) return { status: "enquiry", outcome: "info_given" };
  return { status: "incomplete", outcome: "none" };
}

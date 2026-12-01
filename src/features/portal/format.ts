import { DHAKA_TZ, dhakaParts, formatBdPhone, toAsciiDigits } from "@/lib/validation";

export interface CallListItem {
  id: string;
  started_at: string;
  duration_s: number | null;
  status: string;
  outcome: string | null;
  summary_en: string | null;
  patients: { full_name: string; phone_e164: string } | null;
  call_extractions: {
    patient_name: string | null;
    patient_name_en: string | null;
    phone_e164: string | null;
    phone_raw: string | null;
    reason_for_visit: string | null;
  } | null;
}

export const STATUS_LABELS: Record<string, string> = {
  in_progress: "In progress",
  booked: "Booked",
  enquiry: "Enquiry",
  follow_up_needed: "Follow-up needed",
  incomplete: "Incomplete",
  failed: "Failed",
};

export const OUTCOME_LABELS: Record<string, string> = {
  booked: "Appointment booked",
  rescheduled: "Appointment rescheduled",
  cancelled: "Appointment cancelled",
  callback_needed: "Callback needed",
  info_given: "Information given",
  none: "No outcome",
};

export const STATUS_STYLES: Record<string, string> = {
  in_progress: "bg-sky-50 text-sky-800 ring-sky-200",
  booked: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  enquiry: "bg-indigo-50 text-indigo-800 ring-indigo-200",
  follow_up_needed: "bg-amber-50 text-amber-900 ring-amber-200",
  incomplete: "bg-zinc-100 text-zinc-700 ring-zinc-200",
  failed: "bg-red-50 text-red-800 ring-red-200",
};

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return "—";
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Offset into the call, for transcript timestamps. */
export function formatOffset(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { timeZone: DHAKA_TZ, day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { timeZone: DHAKA_TZ, hour: "numeric", minute: "2-digit", hour12: true });

/** The clinic works in Bangladesh time, so the portal shows it wherever the viewer is. */
export function formatDhaka(iso: string): { date: string; time: string } {
  const at = new Date(iso);
  return { date: dateFormat.format(at), time: timeFormat.format(at).replace(/\s+/g, " ").toLowerCase() };
}

export function callerName(call: Pick<CallListItem, "patients" | "call_extractions">): string {
  return call.patients?.full_name ?? call.call_extractions?.patient_name ?? "Unknown caller";
}

export function callerPhone(call: Pick<CallListItem, "patients" | "call_extractions">): string {
  const e164 = call.patients?.phone_e164 ?? call.call_extractions?.phone_e164;
  if (e164) return formatBdPhone(e164.replace(/^\+88/, ""));
  return call.call_extractions?.phone_raw ?? "—";
}

const digitsOf = (value: string) => toAsciiDigits(value).replace(/\D/g, "").replace(/^(00)?880/, "0");

export function filterCalls(
  calls: CallListItem[],
  filters: { query?: string; status?: string; from?: string; to?: string },
): CallListItem[] {
  const query = filters.query?.trim().toLowerCase() ?? "";
  const queryDigits = digitsOf(query);
  // A phone search is a query made only of digits and phone punctuation, so "14 Nov" is not one.
  const isPhoneQuery = queryDigits.length >= 3 && /^[0-9\s()+-]+$/.test(toAsciiDigits(query));

  return calls.filter((call) => {
    if (filters.status && call.status !== filters.status) return false;

    const day = dhakaParts(new Date(call.started_at)).date;
    if (filters.from && day < filters.from) return false;
    if (filters.to && day > filters.to) return false;

    if (!query) return true;
    const text = [
      call.patients?.full_name,
      call.call_extractions?.patient_name,
      call.call_extractions?.patient_name_en,
      call.call_extractions?.reason_for_visit,
      call.summary_en,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (text.includes(query)) return true;

    if (isPhoneQuery) {
      const phones = [call.patients?.phone_e164, call.call_extractions?.phone_e164, call.call_extractions?.phone_raw].filter(Boolean) as string[];
      return phones.some((phone) => digitsOf(phone).includes(queryDigits));
    }
    return false;
  });
}

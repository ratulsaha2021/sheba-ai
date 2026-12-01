import { describe, expect, it } from "vitest";
import { callerName, callerPhone, filterCalls, formatDhaka, formatDuration, formatOffset, type CallListItem } from "./format";

const call = (overrides: Partial<CallListItem>): CallListItem => ({
  id: "c1",
  started_at: "2026-11-14T10:00:00Z",
  duration_s: 125,
  status: "booked",
  outcome: "booked",
  summary_en: "Booked a check-up.",
  patients: { full_name: "তানভীর আহমেদ", phone_e164: "+8801711234567" },
  call_extractions: { patient_name: "তানভীর আহমেদ", patient_name_en: "Tanvir Ahmed", phone_e164: "+8801711234567", phone_raw: "01711234567", reason_for_visit: "দাঁতে ব্যথা" },
  ...overrides,
});

describe("formatting", () => {
  it("formats durations as m:ss and handles missing values", () => {
    expect(formatDuration(125)).toBe("2:05");
    expect(formatDuration(9)).toBe("0:09");
    expect(formatDuration(3725)).toBe("62:05");
    expect(formatDuration(null)).toBe("—");
  });

  it("formats transcript offsets as mm:ss", () => {
    expect(formatOffset(0)).toBe("00:00");
    expect(formatOffset(65_400)).toBe("01:05");
  });

  it("shows times in Bangladesh time regardless of the viewer's timezone", () => {
    expect(formatDhaka("2026-11-14T10:00:00Z")).toEqual({ date: "14 Nov 2026", time: "4:00 pm" });
    expect(formatDhaka("2026-11-14T19:30:00Z")).toEqual({ date: "15 Nov 2026", time: "1:30 am" });
  });
});

describe("caller identity", () => {
  it("prefers the validated patient record, then the extraction, then a placeholder", () => {
    expect(callerName(call({}))).toBe("তানভীর আহমেদ");
    expect(callerName(call({ patients: null }))).toBe("তানভীর আহমেদ");
    expect(callerName(call({ patients: null, call_extractions: null }))).toBe("Unknown caller");
  });

  it("shows the national phone format, falling back to what was heard", () => {
    expect(callerPhone(call({}))).toBe("01711-234567");
    expect(callerPhone(call({ patients: null, call_extractions: { patient_name: null, patient_name_en: null, phone_e164: null, phone_raw: "0171123", reason_for_visit: null } }))).toBe("0171123");
    expect(callerPhone(call({ patients: null, call_extractions: null }))).toBe("—");
  });
});

describe("filterCalls", () => {
  const calls = [
    call({ id: "a" }),
    call({ id: "b", status: "enquiry", outcome: "info_given", started_at: "2026-11-13T05:00:00Z", patients: { full_name: "সাদিয়া ইসলাম", phone_e164: "+8801911000222" }, call_extractions: null, summary_en: "Asked about fees." }),
    call({ id: "c", status: "follow_up_needed", outcome: "callback_needed", started_at: "2026-11-12T05:00:00Z", patients: null, call_extractions: null, summary_en: null }),
  ];
  const ids = (filters: Parameters<typeof filterCalls>[1]) => filterCalls(calls, filters).map((c) => c.id);

  it("returns everything with no filters", () => {
    expect(ids({})).toEqual(["a", "b", "c"]);
  });

  it("filters by status", () => {
    expect(ids({ status: "enquiry" })).toEqual(["b"]);
  });

  it("searches Bangla name, romanised name, summary and reason, case-insensitively", () => {
    expect(ids({ query: "তানভীর" })).toEqual(["a"]);
    expect(ids({ query: "tanvir" })).toEqual(["a"]);
    expect(ids({ query: "FEES" })).toEqual(["b"]);
    expect(ids({ query: "ব্যথা" })).toEqual(["a"]);
  });

  it("searches phone numbers however they are typed, including Bangla digits", () => {
    expect(ids({ query: "01711234567" })).toEqual(["a"]);
    expect(ids({ query: "+880 1711-234567" })).toEqual(["a"]);
    expect(ids({ query: "০১৯১১" })).toEqual(["b"]);
  });

  it("filters by Bangladesh calendar date range, inclusive", () => {
    expect(ids({ from: "2026-11-13", to: "2026-11-13" })).toEqual(["b"]);
    expect(ids({ from: "2026-11-13" })).toEqual(["a", "b"]);
    expect(ids({ to: "2026-11-12" })).toEqual(["c"]);
  });

  it("combines filters", () => {
    expect(ids({ status: "booked", query: "সাদিয়া" })).toEqual([]);
  });
});

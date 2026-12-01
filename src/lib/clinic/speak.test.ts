import { describe, expect, it } from "vitest";
import { spokenDateBn, spokenTimeBn } from "./speak";

describe("spokenTimeBn", () => {
  it.each([
    ["10:00", "সকাল ১০টা"],
    ["12:00", "দুপুর ১২টা"],
    ["13:30", "দুপুর দেড়টা"],
    ["14:30", "দুপুর আড়াইটা"],
    ["16:00", "বিকেল ৪টা"],
    ["18:30", "সন্ধ্যা সাড়ে ৬টা"],
    ["19:15", "সন্ধ্যা সোয়া ৭টা"],
    ["19:45", "সন্ধ্যা পৌনে ৮টা"],
    ["20:00", "রাত ৮টা"],
    ["09:20", "সকাল ৯টা ২০"],
  ])("%s -> %s", (time, spoken) => {
    expect(spokenTimeBn(time)).toBe(spoken);
  });
});

describe("spokenDateBn", () => {
  it("gives day, month and weekday the way a receptionist would say it", () => {
    expect(spokenDateBn("2026-11-15")).toBe("১৫ নভেম্বর, রবিবার");
    expect(spokenDateBn("2026-12-01")).toBe("১ ডিসেম্বর, মঙ্গলবার");
  });
});

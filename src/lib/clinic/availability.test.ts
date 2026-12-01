import { describe, expect, it } from "vitest";
import { dhakaToUtc } from "@/lib/validation";
import { nearestSlots, openSlotsForDate, partOfDay } from "./availability";
import type { Schedule } from "./types";

const DR_A = "doctor-a";
const DR_B = "doctor-b";

// Sunday 15 Nov 2026. Dr A: 10-12 and 17-19. Dr B: 18-19 only.
const schedules: Schedule[] = [
  { doctorId: DR_A, weekday: 0, startTime: "10:00", endTime: "12:00", slotMinutes: 30 },
  { doctorId: DR_A, weekday: 0, startTime: "17:00", endTime: "19:00", slotMinutes: 30 },
  { doctorId: DR_B, weekday: 0, startTime: "18:00", endTime: "19:00", slotMinutes: 30 },
  { doctorId: DR_A, weekday: 1, startTime: "10:00", endTime: "11:00", slotMinutes: 30 },
];
const SUNDAY = "2026-11-15";
const saturdayAfternoon = new Date("2026-11-14T10:00:00Z"); // Sat 16:00 Dhaka

describe("openSlotsForDate", () => {
  it("expands the weekly timetable into slots for that weekday only", () => {
    const slots = openSlotsForDate({ schedules, booked: [], date: SUNDAY, now: saturdayAfternoon });
    expect(slots.filter((s) => s.doctorId === DR_A).map((s) => s.time)).toEqual([
      "10:00", "10:30", "11:00", "11:30", "17:00", "17:30", "18:00", "18:30",
    ]);
    expect(slots.filter((s) => s.doctorId === DR_B).map((s) => s.time)).toEqual(["18:00", "18:30"]);
  });

  it("returns slots sorted by time and carries the UTC instant", () => {
    const slots = openSlotsForDate({ schedules, booked: [], date: SUNDAY, now: saturdayAfternoon });
    expect(slots.map((s) => s.time)).toEqual([...slots.map((s) => s.time)].sort());
    expect(slots[0].startsAt.toISOString()).toBe("2026-11-15T04:00:00.000Z");
    expect(slots[0].date).toBe(SUNDAY);
  });

  it("removes slots that are already booked for that doctor, not for others", () => {
    const booked = [{ doctorId: DR_A, startsAt: dhakaToUtc(SUNDAY, "18:00")!, durationMin: 30 }];
    const slots = openSlotsForDate({ schedules, booked, date: SUNDAY, now: saturdayAfternoon });
    expect(slots.some((s) => s.doctorId === DR_A && s.time === "18:00")).toBe(false);
    expect(slots.some((s) => s.doctorId === DR_B && s.time === "18:00")).toBe(true);
  });

  it("removes slots that have already started today", () => {
    const sundayNoon = dhakaToUtc(SUNDAY, "12:00")!;
    const slots = openSlotsForDate({ schedules, booked: [], date: SUNDAY, now: sundayNoon });
    expect(slots[0].time).toBe("17:00");
  });

  it("returns nothing on a day with no timetable (clinic closed) or an invalid date", () => {
    expect(openSlotsForDate({ schedules, booked: [], date: "2026-11-20", now: saturdayAfternoon })).toEqual([]);
    expect(openSlotsForDate({ schedules, booked: [], date: "2026-02-31", now: saturdayAfternoon })).toEqual([]);
  });

  it("can be limited to one doctor", () => {
    const slots = openSlotsForDate({ schedules, booked: [], date: SUNDAY, now: saturdayAfternoon, doctorId: DR_B });
    expect(new Set(slots.map((s) => s.doctorId))).toEqual(new Set([DR_B]));
  });
});

describe("partOfDay", () => {
  it("splits the day the way callers talk about it", () => {
    expect(partOfDay("10:30")).toBe("morning");
    expect(partOfDay("12:00")).toBe("afternoon");
    expect(partOfDay("16:59")).toBe("afternoon");
    expect(partOfDay("17:00")).toBe("evening");
  });
});

describe("nearestSlots", () => {
  const slots = openSlotsForDate({ schedules, booked: [], date: SUNDAY, now: saturdayAfternoon });

  it("orders by distance from the requested time, earlier slot first on ties", () => {
    expect(nearestSlots(slots, "17:45", 3).map((s) => s.time)).toEqual(["17:30", "18:00", "18:00"]);
  });

  it("returns at most the requested number", () => {
    expect(nearestSlots(slots, "10:00", 2)).toHaveLength(2);
  });
});

import { describe, expect, it } from "vitest";
import { dhakaParts, dhakaToUtc, namesMatch, normalizeBdPhone, normalizeName, toAsciiDigits, toBanglaDigits, validateSlot } from ".";

describe("digits", () => {
  it("converts Bangla digits to ASCII and back", () => {
    expect(toAsciiDigits("০১৭১১২৩৪৫৬৭")).toBe("01711234567");
    expect(toAsciiDigits("রুম ৩০৫")).toBe("রুম 305");
    expect(toBanglaDigits("2026")).toBe("২০২৬");
  });
});

describe("normalizeBdPhone", () => {
  it.each([
    ["01711234567", "01711234567"],
    ["০১৭১১-২৩৪৫৬৭", "01711234567"],
    ["+880 1711 234567", "01711234567"],
    ["8801911234567", "01911234567"],
    ["008801511234567", "01511234567"],
    ["1711234567", "01711234567"],
  ])("accepts %s", (input, national) => {
    expect(normalizeBdPhone(input)).toEqual({ ok: true, national, e164: `+88${national}` });
  });

  it.each([
    ["", "empty"],
    ["0171123456", "too_short"],
    ["017112345678", "too_long"],
    ["01211234567", "bad_prefix"],
    ["02711234567", "bad_prefix"],
  ])("rejects %s as %s", (input, reason) => {
    expect(normalizeBdPhone(input)).toMatchObject({ ok: false, reason });
  });
});

describe("datetime", () => {
  const now = new Date("2026-11-14T10:00:00Z"); // 16:00 Saturday in Dhaka

  it("reads Dhaka wall-clock parts", () => {
    expect(dhakaParts(now)).toEqual({ date: "2026-11-14", time: "16:00", weekday: 6 });
    expect(dhakaParts(new Date("2026-11-14T19:30:00Z")).date).toBe("2026-11-15");
  });

  it("converts Dhaka time to UTC and rejects impossible dates", () => {
    expect(dhakaToUtc("2026-11-15", "18:00")?.toISOString()).toBe("2026-11-15T12:00:00.000Z");
    expect(dhakaToUtc("2026-02-31", "10:00")).toBeNull();
    expect(dhakaToUtc("2026-11-15", "25:00")).toBeNull();
  });

  it("validates a requested slot", () => {
    expect(validateSlot("2026-11-15", "18:00", now)).toMatchObject({ ok: true, weekday: 0, time: "18:00" });
    expect(validateSlot("২০২৬-১১-১৫", "১৮:০০", now)).toMatchObject({ ok: true, date: "2026-11-15" });
    expect(validateSlot("2026-11-14", "15:00", now)).toEqual({ ok: false, reason: "in_past" });
    expect(validateSlot("2027-06-01", "10:00", now)).toEqual({ ok: false, reason: "too_far" });
    expect(validateSlot("next sunday", "10:00", now)).toEqual({ ok: false, reason: "bad_date" });
    expect(validateSlot("2026-02-31", "10:00", now)).toEqual({ ok: false, reason: "bad_date" });
    expect(validateSlot("2026-11-15", "evening", now)).toEqual({ ok: false, reason: "bad_time" });
  });
});

describe("normalizeName", () => {
  it("cleans whitespace and rejects non-names", () => {
    expect(normalizeName("  তানভীর   আহমেদ ")).toEqual({ ok: true, name: "তানভীর আহমেদ" });
    expect(normalizeName("")).toMatchObject({ ok: false, reason: "empty" });
    expect(normalizeName("০১৭১১")).toMatchObject({ ok: false, reason: "has_digits" });
  });
});

describe("normalizeName limits", () => {
  it("rejects names longer than any real name", () => {
    expect(normalizeName("ক".repeat(80))).toMatchObject({ ok: true });
    expect(normalizeName("ক".repeat(81))).toMatchObject({ ok: false, reason: "too_long" });
  });
});

describe("namesMatch", () => {
  it.each([
    ["তানভীর আহমেদ", "তানভীর আহমেদ"],
    ["তানভীর আহমেদ", "তানভীর"],
    ["তানভীর আহমেদ", "তানভির আহমেদ"],
    ["তানভীর আহমেদ", "তানবীর"],
    ["মেহেদী হাসান", "মেহদী হাসান"],
    ["তানভীর আহমেদ", "জনাব তানভীর"],
  ])("%s ~ %s", (onFile, spoken) => {
    expect(namesMatch(onFile, spoken)).toBe(true);
  });

  it.each([
    ["তানভীর আহমেদ", "রহিম উদ্দিন"],
    ["তানভীর আহমেদ", ""],
    ["তানভীর আহমেদ", "আহ"],
    ["সাদিয়া ইসলাম", "সাদিক"],
  ])("%s !~ %s", (onFile, spoken) => {
    expect(namesMatch(onFile, spoken)).toBe(false);
  });
});

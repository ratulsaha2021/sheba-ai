import { describe, expect, it } from "vitest";
import { callClock } from "./limits";

const START = 1_000_000;
const MIN = 60_000;

describe("callClock", () => {
  it("is quiet for most of the call", () => {
    expect(callClock(START, START + 5 * MIN)).toEqual({ warn: false, hangUp: false, secondsLeft: 600 });
  });

  it("warns during the last minute, counting down", () => {
    expect(callClock(START, START + 14 * MIN + 1_000)).toEqual({ warn: true, hangUp: false, secondsLeft: 59 });
  });

  it("hangs up cleanly a few seconds before the voice session would be cut off", () => {
    // Before: the session simply dropped at 15 minutes and the UI showed "connection lost".
    expect(callClock(START, START + 15 * MIN - 4_000).hangUp).toBe(true);
  });
});

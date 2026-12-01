import { describe, expect, it } from "vitest";
import { classifyMicError, classifySessionFailure } from "./errors";
import { base64ToFloat32, int16ToBase64, sampleRateFromMime } from "./pcm";
import { appendTranscript, type Turn } from "./transcript";

describe("pcm", () => {
  it("round-trips 16-bit PCM through base64 into floats in [-1, 1]", () => {
    const samples = new Int16Array([0, 16384, -16384, 32767, -32768]);
    const floats = base64ToFloat32(int16ToBase64(samples));
    expect(Array.from(floats)).toEqual([0, 0.5, -0.5, 32767 / 32768, -1]);
  });

  it("handles chunks larger than the argument limit of String.fromCharCode", () => {
    const big = new Int16Array(100_000).fill(1234);
    expect(base64ToFloat32(int16ToBase64(big))).toHaveLength(100_000);
  });

  it("reads the sample rate from the mime type, defaulting to the Live API's 24 kHz", () => {
    expect(sampleRateFromMime("audio/pcm;rate=24000")).toBe(24000);
    expect(sampleRateFromMime("audio/pcm; rate=16000")).toBe(16000);
    expect(sampleRateFromMime("audio/pcm")).toBe(24000);
    expect(sampleRateFromMime(undefined)).toBe(24000);
  });
});

describe("appendTranscript", () => {
  it("starts a turn with its speaker and time offset", () => {
    expect(appendTranscript([], "agent", "আসসালামু", 420)).toEqual([{ speaker: "agent", text: "আসসালামু", startedMs: 420 }]);
  });

  it("joins streamed chunks from the same speaker into one turn, keeping the first timestamp", () => {
    let turns: Turn[] = [];
    turns = appendTranscript(turns, "agent", "আসসালামু", 400);
    turns = appendTranscript(turns, "agent", " আলাইকুম,", 900);
    turns = appendTranscript(turns, "agent", " ঢাকা", 1300);
    expect(turns).toEqual([{ speaker: "agent", text: "আসসালামু আলাইকুম, ঢাকা", startedMs: 400 }]);
  });

  it("starts a new turn when the speaker changes", () => {
    let turns = appendTranscript([], "agent", "কীভাবে সাহায্য করতে পারি?", 400);
    turns = appendTranscript(turns, "caller", "appointment নিতে চাই", 5000);
    turns = appendTranscript(turns, "agent", "জি", 8000);
    expect(turns.map((t) => t.speaker)).toEqual(["agent", "caller", "agent"]);
    expect(turns[1].startedMs).toBe(5000);
  });

  it("ignores empty chunks and does not mutate the previous state", () => {
    const before = appendTranscript([], "agent", "জি", 1);
    const after = appendTranscript(before, "agent", "", 2);
    expect(after).toBe(before);
    const next = appendTranscript(before, "agent", " আচ্ছা", 3);
    expect(before[0].text).toBe("জি");
    expect(next[0].text).toBe("জি আচ্ছা");
  });

  it("does not open a turn with whitespace only", () => {
    expect(appendTranscript([], "caller", "  ", 1)).toEqual([]);
  });
});

describe("error classification", () => {
  it("maps browser microphone errors to something we can explain to the visitor", () => {
    expect(classifyMicError(Object.assign(new Error(), { name: "NotAllowedError" }))).toBe("mic_denied");
    expect(classifyMicError(Object.assign(new Error(), { name: "SecurityError" }))).toBe("mic_denied");
    expect(classifyMicError(Object.assign(new Error(), { name: "NotFoundError" }))).toBe("mic_missing");
    expect(classifyMicError(Object.assign(new Error(), { name: "NotReadableError" }))).toBe("mic_busy");
    expect(classifyMicError(new Error("anything else"))).toBe("mic_error");
  });

  it("maps session route failures", () => {
    expect(classifySessionFailure(429, "too_many_calls")).toBe("too_many_calls");
    expect(classifySessionFailure(429, "voice_busy")).toBe("busy");
    expect(classifySessionFailure(429)).toBe("busy");
    expect(classifySessionFailure(503)).toBe("unavailable");
    expect(classifySessionFailure(502)).toBe("unavailable");
  });
});

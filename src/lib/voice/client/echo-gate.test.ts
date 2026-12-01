import { describe, expect, it } from "vitest";
import { chunkRms, EchoGate } from "./echo-gate";

const CHUNK_MS = 100;

/** Feeds a sequence of [rms, agentPlaying] chunks and returns what the gate let through. */
function run(gate: EchoGate, chunks: [number, boolean][], startMs = 0): boolean[] {
  return chunks.map(([rms, playing], i) => gate.allow(rms, playing, startMs + i * CHUNK_MS));
}
const repeat = (n: number, chunk: [number, boolean]): [number, boolean][] => Array.from({ length: n }, () => chunk);

describe("chunkRms", () => {
  it("measures loudness of 16-bit PCM on a 0..1 scale", () => {
    expect(chunkRms(new Int16Array(100))).toBe(0);
    expect(chunkRms(new Int16Array(100).fill(16384))).toBeCloseTo(0.5, 3);
    expect(chunkRms(new Int16Array([32767, -32768, 32767, -32768]))).toBeCloseTo(1, 3);
    expect(chunkRms(new Int16Array(0))).toBe(0);
  });
});

describe("EchoGate", () => {
  it("passes everything while the agent is silent", () => {
    const gate = new EchoGate();
    expect(run(gate, [[0.001, false], [0.04, false], [0.2, false]])).toEqual([true, true, true]);
  });

  it("blocks the agent's own voice leaking back through the speakers", () => {
    const gate = new EchoGate();
    // 3 seconds of steady echo at a level louder than quiet speech.
    expect(run(gate, repeat(30, [0.04, true])).some(Boolean)).toBe(false);
  });

  it("lets a caller on headphones interrupt at normal speaking volume", () => {
    const gate = new EchoGate();
    const result = run(gate, [...repeat(10, [0.002, true]), ...repeat(5, [0.035, true])]);
    expect(result.slice(0, 10).some(Boolean)).toBe(false);
    // Opens on the second loud chunk (one loud chunk alone could be a click) and stays open.
    expect(result.slice(10)).toEqual([false, true, true, true, true]);
  });

  it("lets a caller on speakers interrupt by speaking clearly above the echo", () => {
    const gate = new EchoGate();
    const result = run(gate, [...repeat(15, [0.02, true]), ...repeat(4, [0.09, true])]);
    expect(result.slice(0, 15).some(Boolean)).toBe(false);
    expect(result.slice(-2)).toEqual([true, true]);
  });

  it("does not treat the very start of the agent's speech as an interruption", () => {
    const gate = new EchoGate();
    // Echo arrives before the gate has learned how loud it is.
    expect(run(gate, repeat(6, [0.05, true])).some(Boolean)).toBe(false);
  });

  it("ignores a single loud click while the agent is speaking", () => {
    const gate = new EchoGate();
    const result = run(gate, [...repeat(10, [0.003, true]), [0.3, true], ...repeat(5, [0.003, true])]);
    expect(result.some(Boolean)).toBe(false);
  });

  it("keeps blocking briefly after the agent stops, then opens", () => {
    const gate = new EchoGate();
    run(gate, repeat(10, [0.03, true]));
    // The room is still ringing for a moment after playback ends.
    expect(gate.allow(0.03, false, 1000)).toBe(false);
    expect(gate.allow(0.03, false, 1100)).toBe(false);
    expect(gate.allow(0.03, false, 1300)).toBe(true);
  });

  it("stays open for the rest of an interruption instead of chopping the caller's words", () => {
    const gate = new EchoGate();
    run(gate, [...repeat(10, [0.002, true]), ...repeat(3, [0.05, true])]);
    // A quiet syllable in the middle of the caller's sentence must still go through.
    expect(gate.allow(0.004, true, 1300)).toBe(true);
  });

  it("closes again for the agent's next turn", () => {
    const gate = new EchoGate();
    run(gate, [...repeat(10, [0.002, true]), ...repeat(3, [0.05, true])]);
    run(gate, repeat(10, [0.03, false]), 1300); // caller talks, agent silent
    const next = run(gate, repeat(10, [0.03, true]), 2300); // agent replies, echo again
    expect(next.some(Boolean)).toBe(false);
  });
});

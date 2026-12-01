/** Loudness of a 16-bit PCM chunk on a 0..1 scale. */
export function chunkRms(samples: Int16Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i] / 32768;
    sum += value * value;
  }
  return Math.sqrt(sum / samples.length);
}

interface Options {
  /** Quietest level that can ever count as the caller interrupting. */
  floor?: number;
  /** The caller must be this many times louder than the echo to interrupt. */
  ratio?: number;
  /** At the start of each agent turn, only measure the echo; never open. */
  learnMs?: number;
  /** Keep blocking this long after playback ends, while the room is still ringing. */
  tailMs?: number;
}

/**
 * Decides, chunk by chunk, whether microphone audio should reach the voice model.
 *
 * Problem: when a caller uses speakers, the agent's own voice leaks back into the microphone. The
 * model hears it as the caller talking, interrupts itself and answers its own words (reproduced in
 * the e2e test with E2E_ECHO). Browser echo cancellation helps but is not perfect.
 *
 * Rule: while the agent is speaking, microphone audio is replaced with silence unless it is clearly
 * louder than the echo measured so far - which is what a real interruption looks like. On
 * headphones the echo is near zero, so normal speech interrupts. On speakers the caller has to
 * speak up over the agent, as they would with a person.
 */
export class EchoGate {
  private readonly floor: number;
  private readonly ratio: number;
  private readonly learnMs: number;
  private readonly tailMs: number;
  private echo = 0;
  private playingSince: number | null = null;
  private lastPlayingAt = Number.NEGATIVE_INFINITY;
  private loudStreak = 0;
  private open = false;

  constructor(options: Options = {}) {
    this.floor = options.floor ?? 0.012;
    this.ratio = options.ratio ?? 3;
    this.learnMs = options.learnMs ?? 500;
    this.tailMs = options.tailMs ?? 250;
  }

  /** True when this chunk should be sent as-is; false when it should be sent as silence. */
  allow(rms: number, agentPlaying: boolean, nowMs: number): boolean {
    if (!agentPlaying) {
      this.playingSince = null;
      return this.open || nowMs - this.lastPlayingAt >= this.tailMs;
    }

    if (this.playingSince === null) {
      // A new agent turn: close the gate and re-learn the echo (the caller may have moved).
      this.playingSince = nowMs;
      this.open = false;
      this.loudStreak = 0;
      this.echo *= 0.5;
    }
    this.lastPlayingAt = nowMs;
    if (this.open) return true;

    if (nowMs - this.playingSince < this.learnMs) {
      this.echo = Math.max(this.echo, rms);
      return false;
    }

    if (rms > Math.max(this.floor, this.ratio * this.echo)) {
      // One loud chunk can be a click or a cough; two in a row is someone talking.
      this.loudStreak += 1;
      if (this.loudStreak >= 2) this.open = true;
      return this.open;
    }
    this.loudStreak = 0;
    this.echo += (rms - this.echo) * 0.1;
    return false;
  }
}

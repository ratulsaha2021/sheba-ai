import { OUTPUT_SAMPLE_RATE } from "../config";

const CHUNK = 0x8000;

/** 16-bit PCM -> base64, in slices so large buffers do not overflow the call stack. */
export function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** base64 16-bit little-endian PCM -> floats in [-1, 1] for the Web Audio API. */
export function base64ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const length = binary.length >> 1;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const lo = binary.charCodeAt(i * 2);
    const hi = binary.charCodeAt(i * 2 + 1);
    const value = (hi << 8) | lo;
    out[i] = (value >= 0x8000 ? value - 0x10000 : value) / 0x8000;
  }
  return out;
}

export function sampleRateFromMime(mime: string | undefined): number {
  const match = /rate=(\d+)/.exec(mime ?? "");
  return match ? Number(match[1]) : OUTPUT_SAMPLE_RATE;
}

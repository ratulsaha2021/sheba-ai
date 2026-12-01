import type { ThinkingLevel } from "@google/genai";

/**
 * Voice stack settings. Chosen after a listening test (see README): this model + voice spoke
 * Bangladeshi (not Kolkata) Bangla, handled Bangla-English code-switching and kept low latency.
 */
export const VOICE_MODEL = "gemini-3.1-flash-live-preview";
export const VOICE_NAME = "Zephyr";

/** Live API audio formats: 16 kHz 16-bit mono PCM in, 24 kHz 16-bit mono PCM out. */
export const INPUT_SAMPLE_RATE = 16_000;
export const OUTPUT_SAMPLE_RATE = 24_000;

/** A browser gets this long to open its session, and the session may run this long. */
export const TOKEN_CONNECT_WINDOW_MS = 60_000;
export const TOKEN_SESSION_MS = 15 * 60_000;

/**
 * Text the browser sends once the line is open, so the receptionist speaks first like on a real
 * phone call. It is a stage direction, not something a caller says - the prompt explains it.
 */
export const CALL_START_SIGNAL = "[কল সংযুক্ত হয়েছে]";

/**
 * How much the voice model thinks before answering. MINIMAL is fastest but, once the prompt grew,
 * the model began skipping tool calls and inventing slots and appointments (reschedule e2e).
 * Override with VOICE_THINKING=MINIMAL|LOW|MEDIUM for experiments.
 */
export const VOICE_THINKING = (process.env.VOICE_THINKING ?? "LOW") as ThinkingLevel;

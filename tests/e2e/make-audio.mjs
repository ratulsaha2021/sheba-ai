/**
 * Generates the synthetic caller's lines for the conversation e2e test (once; the WAVs are kept).
 *   node tests/e2e/make-audio.mjs [scenario]
 * Uses Gemini TTS with a different voice from the receptionist. Fictional patient details only.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";
import { SCENARIOS } from "./scenarios.mjs";

process.loadEnvFile(".env.local");
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: "v1beta" } });
const wanted = process.argv[2];
for (const [name, scenario] of Object.entries(SCENARIOS)) {
  if (wanted && wanted !== name) continue;
  const dir = path.join("tests", "e2e", "audio", name);
  mkdirSync(dir, { recursive: true });
  for (const [i, line] of scenario.lines.entries()) {
    const file = path.join(dir, `${String(i + 1).padStart(2, "0")}.wav`);
    if (existsSync(file)) {
      console.log(`exists  ${file}`);
      continue;
    }
    // Gemini 3.8 TTS: the text is spoken verbatim, the style rides along as metadata.
    const interaction = await ai.interactions.create({
      model: process.env.E2E_TTS_MODEL ?? "gemini-3.8-flash-tts",
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text: line,
              annotations: [{ type: "speech_metadata", style: "a Bangladeshi patient on a phone call to a clinic, natural pace, Dhaka accent" }],
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice: scenario.voice }] },
    });
    const data = interaction.output_audio?.data;
    if (!data) throw new Error(`No audio for: ${line}`);
    writeFileSync(file, Buffer.from(data, "base64")); // already a 24 kHz mono 16-bit WAV
    console.log(`wrote   ${file}`);
    await new Promise((r) => setTimeout(r, 22_000)); // free tier: 3 requests per minute
  }
}

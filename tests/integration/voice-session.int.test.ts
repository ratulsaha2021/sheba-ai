/**
 * Integration: the real session route -> real Gemini token -> real Live API session.
 * Needs GEMINI_API_KEY in .env.local and network access. Run with `npm run test:int`.
 */
import { GoogleGenAI, type LiveServerMessage, type Session } from "@google/genai";
import { beforeAll, describe, expect, it } from "vitest";
import { POST } from "@/app/api/voice/session/route";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { CALL_START_SIGNAL } from "@/lib/voice/config";

beforeAll(() => {
  process.loadEnvFile(".env.local");
});

describe("voice session, end to end", () => {
  it("mints a token the browser can use to get a spoken Bangla greeting", async () => {
    const res = await POST(new Request("http://localhost/api/voice/session", { method: "POST", headers: { "x-forwarded-for": "192.0.2.11" } }));
    expect(res.status).toBe(200);
    const { token, model, callId } = (await res.json()) as { token: string; model: string; callId: string };
    expect(token).not.toBe(process.env.GEMINI_API_KEY);

    // From here on this is what the browser does: it only ever holds the token.
    const ai = new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: "v1beta" } });
    let audioBytes = 0;
    let mimeType = "";
    let spoken = "";
    let opened: Session | undefined;

    const outcome = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve("timeout"), 30_000);
      const finish = (why: string) => {
        clearTimeout(timer);
        resolve(why);
      };
      ai.live
        .connect({
          model,
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              for (const part of message.serverContent?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  audioBytes += Buffer.from(part.inlineData.data, "base64").length;
                  mimeType = part.inlineData.mimeType ?? mimeType;
                }
              }
              spoken += message.serverContent?.outputTranscription?.text ?? "";
              if (message.serverContent?.turnComplete) finish("turn_complete");
            },
            onerror: (event) => finish(`error: ${event.message}`),
            onclose: (event) => finish(`closed: ${event.code} ${event.reason}`),
          },
        })
        .then((session) => {
          opened = session;
          session.sendRealtimeInput({ text: CALL_START_SIGNAL });
        })
        .catch((err: Error) => finish(`connect_failed: ${err.message}`));
    });
    // Open sessions count against the free-tier quota, so always hang up.
    opened?.close();
    // This test never finalizes its call, so remove the row instead of leaving a phantom live call.
    await supabaseAdmin().from("calls").delete().eq("id", callId);

    expect(outcome).toBe("turn_complete");
    expect(mimeType).toContain("audio/pcm");
    expect(mimeType).toContain("24000");
    expect(audioBytes).toBeGreaterThan(10_000);
    // The locked system prompt, not the client, decides what the agent says.
    expect(spoken).toMatch(/[ঀ-৿]/);
    expect(spoken).toContain("ঢাকা ডেন্টাল কেয়ার");
    expect(spoken).toContain("আসসালামু আলাইকুম");
    expect(spoken).not.toContain("সংযুক্ত");
    console.log("agent said:", spoken);
  }, 45_000);
});

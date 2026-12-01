import { createHmac } from "node:crypto";
import { EndSensitivity, GoogleGenAI, Modality, StartSensitivity } from "@google/genai";
import { callSigningSecret, signCallToken } from "@/lib/calls/token";
import { getCallStore, getRepo } from "@/lib/server/deps";
import { TOKEN_CONNECT_WINDOW_MS, TOKEN_SESSION_MS, VOICE_MODEL, VOICE_NAME, VOICE_THINKING } from "@/lib/voice/config";
import { buildSystemPrompt } from "@/lib/voice/prompt";
import { TOOL_DECLARATIONS } from "@/lib/voice/tools";

/** A call still open this long after its session token expired was abandoned by the browser. */
const STALE_GRACE_MS = 5 * 60_000;
/** One visitor may start this many calls per window. Generous for a demo, useless for abuse. */
const CALLS_PER_VISITOR = Number(process.env.VOICE_CALLS_PER_VISITOR) || 4;
const VISITOR_WINDOW_MS = 10 * 60_000;
/** Calls in progress at once. The free voice quota is shared, so beyond this new callers wait. */
const MAX_OPEN_CALLS = 8;

/**
 * A stable, non-reversible key for the visitor, used only for rate limiting. The IP address
 * itself is never stored. On Vercel the first x-forwarded-for entry is the client.
 */
function visitorKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip") || "unknown";
  return createHmac("sha256", callSigningSecret()).update(`visitor:${ip}`).digest("hex").slice(0, 32);
}

/**
 * Starts a call: creates the call record, then gives the browser what it needs to talk to the
 * voice model directly.
 *
 * The browser never sees GEMINI_API_KEY. It receives a single-use token that expires quickly and
 * has the model, voice, prompt and tools locked in on the server, so a visitor cannot repurpose it.
 * It also receives a call token (HMAC of the call id) that authorises tool calls and the final
 * transcript upload for this call only.
 */
export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "voice_not_configured" }, { status: 503 });
  }

  const now = Date.now();
  const expiresAt = new Date(now + TOKEN_SESSION_MS).toISOString();
  const store = getCallStore();
  const visitor = visitorKey(request);
  let callId: string | undefined;

  // Housekeeping, never allowed to block a new call.
  await store.closeStaleCalls(new Date(now - TOKEN_SESSION_MS - STALE_GRACE_MS)).catch((err) => {
    console.error("[voice/session] could not close stale calls", err);
  });

  try {
    const [recent, open] = await Promise.all([
      store.countRecentCalls(visitor, new Date(now - VISITOR_WINDOW_MS)),
      store.countOpenCalls(new Date(now - TOKEN_SESSION_MS - STALE_GRACE_MS)),
    ]);
    if (recent >= CALLS_PER_VISITOR) return Response.json({ error: "too_many_calls" }, { status: 429 });
    if (open >= MAX_OPEN_CALLS) return Response.json({ error: "voice_busy" }, { status: 429 });

    const [context, id] = await Promise.all([getRepo().getContext(), store.startCall(VOICE_MODEL, visitor)]);
    callId = id;

    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta" } });
    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: expiresAt,
        newSessionExpireTime: new Date(now + TOKEN_CONNECT_WINDOW_MS).toISOString(),
        liveConnectConstraints: {
          model: VOICE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction: buildSystemPrompt(context, new Date(now)),
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_NAME } } },
            thinkingConfig: { thinkingLevel: VOICE_THINKING },
            tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
            // Callers on a phone-like setup often speak softly and pause mid-sentence ("আমার নাম... উম...").
            // High start sensitivity catches quiet speech; low end sensitivity waits through short pauses.
            realtimeInputConfig: {
              automaticActivityDetection: {
                startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                prefixPaddingMs: 200,
                silenceDurationMs: 800,
              },
            },
            // Hints stop the transcriber guessing Spanish/Chinese for short or noisy utterances.
            inputAudioTranscription: { languageCodes: ["bn-BD", "en-US"] },
            outputAudioTranscription: {},
          },
        },
      },
    });

    if (!token.name) throw new Error("Token response had no name");
    return Response.json({
      callId,
      callToken: signCallToken(callId, callSigningSecret()),
      token: token.name,
      model: VOICE_MODEL,
      expiresAt,
    });
  } catch (err) {
    console.error("[voice/session] could not start call", err);
    const message = err instanceof Error ? err.message : String(err);
    if (callId) await store.failCall(callId, message).catch(() => {});
    // 429 lets the UI say "the line is busy, try again in a minute" instead of a generic error.
    return (err as { status?: number })?.status === 429
      ? Response.json({ error: "voice_busy" }, { status: 429 })
      : Response.json({ error: "voice_unavailable" }, { status: 502 });
  }
}

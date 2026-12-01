import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyCallToken } from "@/lib/calls/token";
import { fakeContext } from "@/lib/clinic/testing/fake-repo";

const create = vi.fn();
const constructed = vi.fn();
const startCall = vi.fn();
const failCall = vi.fn();
const closeStaleCalls = vi.fn();
const countRecentCalls = vi.fn();
const countOpenCalls = vi.fn();

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    authTokens = { create };
    constructor(options: unknown) {
      constructed(options);
    }
  },
  Modality: { AUDIO: "AUDIO" },
  StartSensitivity: { START_SENSITIVITY_HIGH: "START_SENSITIVITY_HIGH" },
  EndSensitivity: { END_SENSITIVITY_LOW: "END_SENSITIVITY_LOW" },
  ThinkingLevel: { MINIMAL: "MINIMAL" },
}));

vi.mock("@/lib/server/deps", () => ({
  getRepo: () => ({ getContext: async () => fakeContext }),
  getCallStore: () => ({ startCall, failCall, closeStaleCalls, countRecentCalls, countOpenCalls }),
}));

import { POST } from "./route";

const req = (ip = "203.0.113.7") => new Request("http://localhost/api/voice/session", { method: "POST", headers: { "x-forwarded-for": `${ip}, 10.0.0.1` } });

const CALL_ID = "0b0e7a52-7a0f-4d0b-9a47-0d2f4a1c9e11";

describe("POST /api/voice/session", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T10:00:00Z"));
    vi.stubEnv("GEMINI_API_KEY", "server-secret-key");
    vi.stubEnv("CALL_SIGNING_SECRET", "signing-secret");
    vi.spyOn(console, "error").mockImplementation(() => {});
    create.mockReset();
    constructed.mockReset();
    startCall.mockReset().mockResolvedValue(CALL_ID);
    failCall.mockReset().mockResolvedValue(undefined);
    closeStaleCalls.mockReset().mockResolvedValue(undefined);
    countRecentCalls.mockReset().mockResolvedValue(0);
    countOpenCalls.mockReset().mockResolvedValue(0);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("returns 503 when the server has no API key, without creating a call", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const res = await POST(req());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "voice_not_configured" });
    expect(create).not.toHaveBeenCalled();
    expect(startCall).not.toHaveBeenCalled();
  });

  it("creates the call record and returns a short-lived token, never the API key", async () => {
    create.mockResolvedValue({ name: "auth_tokens/abc123" });
    const res = await POST(req());
    const text = await res.text();
    const body = JSON.parse(text);

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      callId: CALL_ID,
      token: "auth_tokens/abc123",
      model: "gemini-3.1-flash-live-preview",
      expiresAt: "2026-11-14T10:15:00.000Z",
    });
    expect(verifyCallToken(CALL_ID, body.callToken, "signing-secret")).toBe(true);
    expect(text).not.toContain("server-secret-key");
    expect(text).not.toContain("signing-secret");
    expect(startCall).toHaveBeenCalledWith("gemini-3.1-flash-live-preview", expect.stringMatching(/^[0-9a-f]{32}$/));
    expect(constructed).toHaveBeenCalledWith(expect.objectContaining({ apiKey: "server-secret-key" }));
  });

  it("closes calls that were abandoned without hanging up, and survives that cleanup failing", async () => {
    create.mockResolvedValue({ name: "auth_tokens/abc123" });
    await POST(req());
    expect(closeStaleCalls).toHaveBeenCalledWith(new Date("2026-11-14T09:40:00.000Z"));

    closeStaleCalls.mockRejectedValue(new Error("db hiccup"));
    expect((await POST(req())).status).toBe(200);
  });

  it("locks the token to one use, a one-minute connect window and the receptionist config", async () => {
    create.mockResolvedValue({ name: "auth_tokens/abc123" });
    await POST(req());

    const { config } = create.mock.calls[0][0];
    expect(config.uses).toBe(1);
    expect(config.newSessionExpireTime).toBe("2026-11-14T10:01:00.000Z");
    expect(config.expireTime).toBe("2026-11-14T10:15:00.000Z");

    const locked = config.liveConnectConstraints;
    expect(locked.model).toBe("gemini-3.1-flash-live-preview");
    expect(locked.config.responseModalities).toEqual(["AUDIO"]);
    expect(locked.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Zephyr");
    expect(locked.config.systemInstruction).toContain("আজ শনিবার, 2026-11-14");
    expect(locked.config.systemInstruction).toContain("ডা. নুসরাত জাহান");
    expect(locked.config.inputAudioTranscription.languageCodes).toEqual(["bn-BD", "en-US"]);
    expect(locked.config.outputAudioTranscription).toEqual({});
    const toolNames = locked.config.tools[0].functionDeclarations.map((d: { name: string }) => d.name);
    expect(toolNames).toContain("book_appointment");
    expect(toolNames).toContain("end_call");
  });

  it("returns 502 without leaking details and marks the call failed when the provider fails", async () => {
    create.mockRejectedValue(new Error("quota exceeded for key server-secret-key"));
    const res = await POST(req());
    const text = await res.text();
    expect(res.status).toBe(502);
    expect(JSON.parse(text)).toEqual({ error: "voice_unavailable" });
    expect(text).not.toContain("server-secret-key");
    expect(failCall).toHaveBeenCalledWith(CALL_ID, expect.stringContaining("quota"));
  });

  it("reports a busy line distinctly when the provider is rate limited", async () => {
    create.mockRejectedValue(Object.assign(new Error("Resource exhausted"), { status: 429 }));
    const res = await POST(req());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "voice_busy" });
  });

  it("limits how many calls one visitor can start, without storing their IP address", async () => {
    // Pen test: one client started 8 sessions in 3 seconds.
    create.mockResolvedValue({ name: "auth_tokens/abc123" });
    countRecentCalls.mockResolvedValue(4);
    const res = await POST(req());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "too_many_calls" });
    expect(startCall).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();

    const [hash, since] = countRecentCalls.mock.calls[0];
    expect(hash).not.toContain("203.0.113.7");
    expect(since).toEqual(new Date("2026-11-14T09:50:00.000Z"));
  });

  it("gives each visitor their own limit, keyed on the first forwarded address", async () => {
    create.mockResolvedValue({ name: "auth_tokens/abc123" });
    await POST(req("203.0.113.7"));
    await POST(req("198.51.100.2"));
    const [a, b] = countRecentCalls.mock.calls.map((call) => call[0]);
    expect(a).not.toBe(b);
  });

  it("refuses new calls when too many are already in progress, protecting the shared quota", async () => {
    create.mockResolvedValue({ name: "auth_tokens/abc123" });
    countOpenCalls.mockResolvedValue(8);
    const res = await POST(req());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "voice_busy" });
    expect(startCall).not.toHaveBeenCalled();
  });

  it("tunes voice detection to catch quiet speakers and not cut them off mid-sentence", async () => {
    // Real calls: a quietly spoken name was missed twice and the caller had to repeat it.
    create.mockResolvedValue({ name: "auth_tokens/abc123" });
    await POST(req());
    const vad = create.mock.calls[0][0].config.liveConnectConstraints.config.realtimeInputConfig.automaticActivityDetection;
    expect(vad).toEqual({ startOfSpeechSensitivity: "START_SENSITIVITY_HIGH", endOfSpeechSensitivity: "END_SENSITIVITY_LOW", prefixPaddingMs: 200, silenceDurationMs: 800 });
  });

  it("returns 502 when the provider answers without a token", async () => {
    create.mockResolvedValue({});
    expect((await POST(req())).status).toBe(502);
  });
});

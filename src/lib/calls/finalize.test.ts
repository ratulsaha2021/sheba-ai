import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmExtraction } from "./extraction";
import { finalizeCall, type CallStore, type FinalizeInput, type StoredRecording, type TranscriptRow } from "./finalize";

const CALL = "call-1";
const startedAt = new Date("2026-11-14T10:00:00Z");
const now = new Date("2026-11-14T10:02:05Z");
const AUDIO = Buffer.from("fake-webm");

const llm: LlmExtraction = {
  patient_name: "তানভীর আহমেদ",
  patient_name_en: "Tanvir Ahmed",
  phone_as_heard: "01711234567",
  reason_for_visit: "দাঁতে ব্যথা",
  reason_for_visit_en: "Toothache",
  preferred_date: "2026-11-15",
  preferred_time: "18:00",
  intent: "book",
  resolved: true,
  summary_bn: "রবিবার সন্ধ্যা ৬টায় অ্যাপয়েন্টমেন্ট নেওয়া হয়েছে।",
  summary_en: "Booked for Sunday 6pm.",
  notes: null,
  turns_en: ["Hello, Dhaka Dental Care.", "I have a toothache."],
  turns_bn: [],
};

function makeStore(overrides: Partial<Awaited<ReturnType<CallStore["getCall"]>>> = {}) {
  const store = {
    getCall: vi.fn(async () => ({ id: CALL, status: "in_progress", startedAt, patientId: "pat-1", ...overrides })),
    claimForFinalize: vi.fn(async () => true),
    listEvents: vi.fn(async () => [
      { type: "tool_call", payload: { name: "check_availability" } },
      { type: "appointment_booked", payload: { date: "2026-11-15", time: "18:00", doctor_id: "doc-1" } },
    ]),
    getPatient: vi.fn(async () => ({ fullName: "তানভীর আহমেদ", phoneE164: "+8801711234567" })),
    downloadRecording: vi.fn(async (): Promise<StoredRecording | null> => ({ data: AUDIO, mimeType: "audio/webm", path: `calls/${CALL}.webm` })),
    saveTranscript: vi.fn(async () => {}),
    saveExtraction: vi.fn(async () => {}),
    finishCall: vi.fn(async () => {}),
  };
  return store satisfies CallStore;
}

const input: FinalizeInput = {
  callId: CALL,
  endReason: "caller_hangup",
  hasRecording: true,
  turns: [
    { speaker: "agent", text: "আসসালামু আলাইকুম, ঢাকা ডেন্টাল কেয়ার।", startedMs: 400 },
    { speaker: "caller", text: "आमार दांते बेथा।", startedMs: 5200 },
  ],
};

let store: ReturnType<typeof makeStore>;
const savedRows = () => (store.saveTranscript.mock.calls as unknown as [string, TranscriptRow[]][])[0][1];
beforeEach(() => {
  store = makeStore();
});

describe("finalizeCall", () => {
  it("stores the transcript with speakers, timestamps and translations", async () => {
    await finalizeCall({ store, extract: async () => llm, now }, input);
    expect(savedRows()).toEqual([
      { seq: 0, speaker: "agent", text_bn: "আসসালামু আলাইকুম, ঢাকা ডেন্টাল কেয়ার।", text_en: "Hello, Dhaka Dental Care.", text_raw: null, started_ms: 400 },
      { seq: 1, speaker: "caller", text_bn: "आमार दांते बेथा।", text_en: "I have a toothache.", text_raw: null, started_ms: 5200 },
    ]);
  });

  it("strips speaker labels the translation model sometimes copies into its output", async () => {
    const labelled = { ...llm, turns_en: ["AGENT: Hello, Dhaka Dental Care.", "Caller:  I have a toothache."] };
    await finalizeCall({ store, extract: async () => labelled, now }, input);
    expect(savedRows().map((t) => t.text_en)).toEqual(["Hello, Dhaka Dental Care.", "I have a toothache."]);
  });

  describe("re-transcription from the recording", () => {
    // Real calls: the live transcriber rendered Bangla speech as Hindi script or English.
    const corrected = { ...llm, turns_bn: ["আসসালামু আলাইকুম, ঢাকা ডেন্টাল কেয়ার।", "আমার দাঁতে ব্যথা।"] };

    it("gives the recording to the extractor", async () => {
      const extract = vi.fn(async () => corrected);
      await finalizeCall({ store, extract, now }, input);
      expect(extract).toHaveBeenCalledWith(expect.any(Array), startedAt, { data: AUDIO, mimeType: "audio/webm" });
    });

    it("replaces what the caller said with the version heard in the recording, keeping the live text for audit", async () => {
      await finalizeCall({ store, extract: async () => corrected, now }, input);
      expect(savedRows()[1]).toMatchObject({ speaker: "caller", text_bn: "আমার দাঁতে ব্যথা।", text_raw: "आमार दांते बेथा।" });
    });

    it("never rewrites the agent's lines, which come from the model's own output", async () => {
      const tampered = { ...corrected, turns_bn: ["সম্পূর্ণ অন্য কথা", "আমার দাঁতে ব্যথা।"] };
      await finalizeCall({ store, extract: async () => tampered, now }, input);
      expect(savedRows()[0]).toMatchObject({ text_bn: "আসসালামু আলাইকুম, ঢাকা ডেন্টাল কেয়ার।", text_raw: null });
    });

    it("repairs an agent line only when the live transcript has characters from another script", async () => {
      // Reschedule e2e: the agent line was transcribed as "জি, অবশ্যই帮助 করা যাবে।".
      const glitch = { ...input, turns: [{ speaker: "agent" as const, text: "জি, অবশ্যই帮助 করা যাবে।", startedMs: 400 }, input.turns[1]] };
      const fixed = { ...corrected, turns_bn: ["জি, অবশ্যই সাহায্য করা যাবে।", "আমার দাঁতে ব্যথা।"] };
      await finalizeCall({ store, extract: async () => fixed, now }, glitch);
      expect(savedRows()[0]).toMatchObject({ text_bn: "জি, অবশ্যই সাহায্য করা যাবে।", text_raw: "জি, অবশ্যই帮助 করা যাবে।" });
    });

    it("ignores a correction that does not line up turn for turn", async () => {
      await finalizeCall({ store, extract: async () => ({ ...llm, turns_bn: ["only one line"] }), now }, input);
      expect(savedRows()[1]).toMatchObject({ text_bn: "आमार दांते बेथा।", text_raw: null });
    });

    it("marks the call as checked against audio only when that actually happened", async () => {
      await finalizeCall({ store, extract: async () => corrected, now }, input);
      expect(store.finishCall).toHaveBeenLastCalledWith(CALL, expect.objectContaining({ audioVerified: true }));

      store = makeStore();
      store.downloadRecording.mockResolvedValue(null);
      await finalizeCall({ store, extract: async () => corrected, now }, input);
      expect(savedRows()[1].text_bn).toBe("आमार दांते बेथा।");
      expect(store.finishCall).toHaveBeenLastCalledWith(CALL, expect.objectContaining({ audioVerified: false }));
    });
  });

  it("stores a validated extraction built from tool facts", async () => {
    await finalizeCall({ store, extract: async () => llm, now }, input);
    expect(store.saveExtraction).toHaveBeenCalledWith(
      CALL,
      expect.objectContaining({ phone_e164: "+8801711234567", preferred_time: "18:00", doctor_id: "doc-1" }),
    );
  });

  it("closes the call with duration, status from the audit trail, summary and recording path", async () => {
    const result = await finalizeCall({ store, extract: async () => llm, now }, input);
    expect(result).toEqual({ ok: true, status: "booked", outcome: "booked" });
    expect(store.finishCall).toHaveBeenCalledWith(CALL, {
      endedAt: now,
      durationS: 125,
      status: "booked",
      outcome: "booked",
      intent: "book",
      summaryBn: llm.summary_bn,
      summaryEn: llm.summary_en,
      endReason: "caller_hangup",
      recordingPath: `calls/${CALL}.webm`,
      audioVerified: false,
    });
  });

  it("files a Safari (MP4) recording under its own path and type", async () => {
    store.downloadRecording.mockResolvedValue({ data: AUDIO, mimeType: "audio/mp4", path: `calls/${CALL}.m4a` });
    const extract = vi.fn(async () => llm);
    await finalizeCall({ store, extract, now }, input);
    expect(extract).toHaveBeenCalledWith(expect.any(Array), startedAt, { data: AUDIO, mimeType: "audio/mp4" });
    expect(store.finishCall).toHaveBeenCalledWith(CALL, expect.objectContaining({ recordingPath: `calls/${CALL}.m4a` }));
  });

  it("does not trust the browser's claim that a recording exists", async () => {
    // Pen test: hasRecording: true with nothing uploaded left a broken player in the portal.
    store.downloadRecording.mockResolvedValue(null);
    await finalizeCall({ store, extract: async () => llm, now }, input);
    expect(store.finishCall).toHaveBeenCalledWith(CALL, expect.objectContaining({ recordingPath: null }));
  });

  it("does not look for a recording the browser says it never made", async () => {
    await finalizeCall({ store, extract: async () => llm, now }, { ...input, hasRecording: false });
    expect(store.downloadRecording).not.toHaveBeenCalled();
  });

  it("still closes the call when the language model fails, using the audit trail alone", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await finalizeCall({ store, extract: async () => Promise.reject(new Error("quota")), now }, input);
    expect(result).toEqual({ ok: true, status: "booked", outcome: "booked" });
    expect(savedRows()).toEqual(expect.arrayContaining([expect.objectContaining({ text_en: null })]));
    expect(store.finishCall).toHaveBeenCalledWith(CALL, expect.objectContaining({ status: "booked", summaryBn: null, intent: null }));
  });

  it("files the call from the transcript alone when the recording cannot be used", async () => {
    // Integration test: a corrupt recording made the model reject the whole request, losing the summary.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const extract = vi.fn(async (_t: TranscriptRow[], _s: Date, audio: unknown) => {
      if (audio) throw new Error("400 invalid argument");
      return llm;
    });
    await finalizeCall({ store, extract, now }, input);
    expect(extract).toHaveBeenCalledTimes(2);
    expect(extract.mock.calls[1][2]).toBeNull();
    expect(store.finishCall).toHaveBeenCalledWith(CALL, expect.objectContaining({ summaryEn: llm.summary_en, audioVerified: false }));
  });

  it("does not call the language model for a call where nobody spoke", async () => {
    const extract = vi.fn(async () => llm);
    store.listEvents.mockResolvedValue([]);
    store.getCall.mockResolvedValue({ id: CALL, status: "in_progress", startedAt, patientId: null });
    const result = await finalizeCall({ store, extract, now }, { ...input, turns: [], hasRecording: false });
    expect(extract).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true, status: "incomplete", outcome: "none" });
    expect(store.finishCall).toHaveBeenCalledWith(CALL, expect.objectContaining({ recordingPath: null }));
  });

  it("marks a call that errored before any outcome as failed", async () => {
    store.listEvents.mockResolvedValue([]);
    const result = await finalizeCall({ store, extract: async () => ({ ...llm, resolved: false }), now }, { ...input, endReason: "error" });
    expect(result).toMatchObject({ status: "failed" });
  });

  it("is idempotent: a call that is already closed is not rewritten", async () => {
    store = makeStore({ status: "booked" });
    const result = await finalizeCall({ store, extract: async () => llm, now }, input);
    expect(result).toEqual({ ok: true, status: "booked", outcome: null, alreadyFinal: true });
    expect(store.finishCall).not.toHaveBeenCalled();
    expect(store.saveTranscript).not.toHaveBeenCalled();
  });

  it("lets only one of several simultaneous finalize requests do the work", async () => {
    // Pen test: three requests at once each ran the language model.
    store.claimForFinalize.mockResolvedValue(false);
    const extract = vi.fn(async () => llm);
    const result = await finalizeCall({ store, extract, now }, input);
    expect(result).toMatchObject({ ok: true, alreadyFinal: true });
    expect(extract).not.toHaveBeenCalled();
    expect(store.saveTranscript).not.toHaveBeenCalled();
    expect(store.finishCall).not.toHaveBeenCalled();
  });

  it("reports an unknown call", async () => {
    store.getCall.mockResolvedValue(null as never);
    expect(await finalizeCall({ store, extract: async () => llm, now }, input)).toEqual({ ok: false, error: "not_found" });
  });

  it("drops empty turns, clamps oversized input and ignores unknown speakers", async () => {
    const turns = [
      { speaker: "caller", text: "   ", startedMs: 1 },
      { speaker: "robot", text: "x", startedMs: 2 },
      { speaker: "caller", text: "ক".repeat(5000), startedMs: -5 },
    ] as FinalizeInput["turns"];
    await finalizeCall({ store, extract: async () => ({ ...llm, turns_en: [] }), now }, { ...input, turns });
    expect(savedRows()).toHaveLength(1);
    expect(savedRows()[0].text_bn).toHaveLength(2000);
    expect(savedRows()[0].started_ms).toBe(0);
  });

  it("clamps timestamps to the length of the call", async () => {
    // Pen test: a timestamp above the 32-bit integer range made finalize fail and left the call open.
    const turns = [{ speaker: "caller", text: "হ্যালো", startedMs: 3_000_000_000 }] as FinalizeInput["turns"];
    await finalizeCall({ store, extract: async () => llm, now }, { ...input, turns });
    expect(savedRows()[0].started_ms).toBe(125_000);
  });
});

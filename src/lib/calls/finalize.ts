import { buildExtraction, type ExtractionRow, type LlmExtraction } from "./extraction";
import { deriveCallResult, type CallOutcome, type CallStatus } from "./status";

export type Speaker = "agent" | "caller";

export interface TranscriptRow {
  seq: number;
  speaker: Speaker;
  /** What is shown to staff. For caller turns this is the re-transcription when one exists. */
  text_bn: string;
  text_en: string | null;
  /** The live speech-to-text, kept only when text_bn was replaced by the re-transcription. */
  text_raw: string | null;
  started_ms: number;
}

export interface CallAudio {
  data: Buffer;
  mimeType: string;
}

export interface StoredRecording extends CallAudio {
  path: string;
}

/** Chrome, Edge and Firefox record WebM/Opus; Safari records MP4/AAC. */
export const RECORDING_TYPES = { "audio/webm": "webm", "audio/mp4": "m4a" } as const;
export type RecordingType = keyof typeof RECORDING_TYPES;

/** Storage the finalizer needs; implemented by SupabaseCallStore, faked in unit tests. */
export interface CallStore {
  getCall(id: string): Promise<{ id: string; status: string; startedAt: Date; patientId: string | null } | null>;
  /** Atomically marks the call as being finalized. False means another request got there first. */
  claimForFinalize(id: string, now: Date): Promise<boolean>;
  listEvents(id: string): Promise<{ type: string; payload: Record<string, unknown> }[]>;
  getPatient(id: string): Promise<{ fullName: string; phoneE164: string } | null>;
  /** The uploaded recording, or null if nothing was uploaded for this call. */
  downloadRecording(id: string): Promise<StoredRecording | null>;
  saveTranscript(id: string, rows: TranscriptRow[]): Promise<void>;
  saveExtraction(id: string, row: ExtractionRow): Promise<void>;
  finishCall(
    id: string,
    result: {
      endedAt: Date;
      durationS: number;
      status: CallStatus;
      outcome: CallOutcome;
      intent: LlmExtraction["intent"] | null;
      summaryBn: string | null;
      summaryEn: string | null;
      endReason: string;
      recordingPath: string | null;
      /** True when the caller's lines were re-transcribed from the recording. */
      audioVerified: boolean;
    },
  ): Promise<void>;
}

export interface FinalizeInput {
  callId: string;
  endReason: string;
  hasRecording: boolean;
  turns: { speaker: Speaker; text: string; startedMs: number }[];
}

export type Extractor = (turns: TranscriptRow[], callStartedAt: Date, audio: CallAudio | null) => Promise<LlmExtraction>;

export type FinalizeResult =
  | { ok: true; status: string; outcome: CallOutcome | null; alreadyFinal?: true }
  | { ok: false; error: "not_found" };

const MAX_TURNS = 400;
const MAX_TURN_CHARS = 2000;
const END_REASONS = new Set(["caller_hangup", "agent_ended", "error", "timeout"]);

/** Letters that never belong in a Bangla/English call: Devanagari (except the shared danda), CJK, kana. */
const FOREIGN_SCRIPT = /[ऄ-ह一-鿿぀-ヿ]/;

export const recordingPathFor = (callId: string, type: RecordingType = "audio/webm") => `calls/${callId}.${RECORDING_TYPES[type]}`;

/** The browser is untrusted: keep only well-formed turns and bound their size and timestamps. */
function cleanTurns(turns: FinalizeInput["turns"], callLengthMs: number): TranscriptRow[] {
  return (Array.isArray(turns) ? turns : [])
    .filter((t) => (t?.speaker === "agent" || t?.speaker === "caller") && typeof t.text === "string" && t.text.trim())
    .slice(0, MAX_TURNS)
    .map((t, seq) => ({
      seq,
      speaker: t.speaker,
      text_bn: t.text.trim().slice(0, MAX_TURN_CHARS),
      text_en: null,
      text_raw: null,
      // A turn cannot start before the call or after it ended.
      started_ms: Math.min(callLengthMs, Math.max(0, Math.round(Number(t.startedMs) || 0))),
    }));
}

/**
 * Runs once when a call ends: store the transcript, extract and validate the structured fields,
 * and close the call record. The language model is optional here - if it is unavailable the call
 * is still closed correctly from the tool audit trail.
 */
export async function finalizeCall(
  deps: { store: CallStore; extract: Extractor; now: Date },
  input: FinalizeInput,
): Promise<FinalizeResult> {
  const { store, now } = deps;
  const call = await store.getCall(input.callId);
  if (!call) return { ok: false, error: "not_found" };
  const alreadyFinal = { ok: true, status: call.status, outcome: null, alreadyFinal: true } as const;
  if (call.status !== "in_progress") return alreadyFinal;
  if (!(await store.claimForFinalize(call.id, now))) return alreadyFinal;

  const callLengthMs = Math.max(0, now.getTime() - call.startedAt.getTime());
  const turns = cleanTurns(input.turns, callLengthMs);
  const callerTurns = turns.filter((t) => t.speaker === "caller").length;
  const endReason = END_REASONS.has(input.endReason) ? input.endReason : "caller_hangup";
  const [events, patient, recording] = await Promise.all([
    store.listEvents(call.id),
    call.patientId ? store.getPatient(call.patientId) : Promise.resolve(null),
    // The browser only claims a recording exists; believe it once the file is actually there.
    input.hasRecording ? store.downloadRecording(call.id).catch(() => null) : Promise.resolve(null),
  ]);
  let audio: CallAudio | null = recording ? { data: recording.data, mimeType: recording.mimeType } : null;

  let llm: LlmExtraction | null = null;
  if (callerTurns > 0) {
    try {
      llm = await deps.extract(turns, call.startedAt, audio);
    } catch (err) {
      console.error(`[finalize] extraction failed for call ${call.id}${audio ? " (with audio)" : ""}`, err);
      if (audio) {
        // A truncated or unreadable recording must not cost the summary: retry from the transcript.
        audio = null;
        try {
          llm = await deps.extract(turns, call.startedAt, null);
        } catch (retryErr) {
          console.error(`[finalize] extraction failed for call ${call.id}`, retryErr);
        }
      }
    }
  }

  // The live transcriber often renders the caller's Bangla as English or Hindi script. When the
  // recording is available the extractor re-transcribes each caller turn from the audio. Agent
  // turns are the voice model's own output and are never rewritten.
  const corrections = audio && llm?.turns_bn?.length === turns.length ? llm.turns_bn : null;
  // The model sometimes copies the "AGENT:" / "CALLER:" labels from its input into its output.
  const unlabel = (text: string | undefined) => text?.replace(/^\s*(agent|caller)\s*:\s*/i, "").trim() || null;
  let corrected = 0;
  const rows = turns.map((turn, i) => {
    // Agent lines are the model's own words; only repair them when the live transcript contains
    // stray characters from another script (Devanagari, CJK, kana), which the voice model emits rarely.
    const repairable = turn.speaker === "caller" || FOREIGN_SCRIPT.test(turn.text_bn);
    const heard = repairable ? unlabel(corrections?.[i])?.slice(0, MAX_TURN_CHARS) : null;
    if (heard && heard !== turn.text_bn) {
      corrected += 1;
      return { ...turn, text_bn: heard, text_raw: turn.text_bn, text_en: unlabel(llm?.turns_en?.[i]) };
    }
    return { ...turn, text_en: unlabel(llm?.turns_en?.[i]) };
  });
  await store.saveTranscript(call.id, rows);

  const lastBooking = [...events].reverse().find((e) => e.type === "appointment_booked" || e.type === "appointment_rescheduled");
  const extraction = buildExtraction({
    llm,
    now,
    patient,
    booked: lastBooking
      ? { date: String(lastBooking.payload.date), time: String(lastBooking.payload.time), doctorId: String(lastBooking.payload.doctor_id ?? "") }
      : null,
  });
  await store.saveExtraction(call.id, { ...extraction, doctor_id: extraction.doctor_id || null, model: llm?.model ?? null });

  const result = deriveCallResult({
    events: events.map((e) => e.type),
    callerTurns,
    endReason,
    resolved: llm?.resolved ?? false,
  });
  await store.finishCall(call.id, {
    endedAt: now,
    durationS: Math.round(callLengthMs / 1000),
    status: result.status,
    outcome: result.outcome,
    intent: llm?.intent ?? null,
    summaryBn: llm?.summary_bn?.trim() || null,
    summaryEn: llm?.summary_en?.trim() || null,
    endReason,
    recordingPath: recording?.path ?? null,
    audioVerified: corrected > 0,
  });
  return { ok: true, ...result };
}

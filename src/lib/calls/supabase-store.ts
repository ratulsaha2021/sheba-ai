import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExtractionRow } from "./extraction";
import { RECORDING_TYPES, recordingPathFor, type CallStore, type RecordingType, type StoredRecording, type TranscriptRow } from "./finalize";

export const RECORDINGS_BUCKET = "recordings";

const check = (error: { message: string } | null, what: string) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

/** Call records in Supabase: one row per call, plus transcript, extraction and recording. */
export class SupabaseCallStore implements CallStore {
  constructor(
    private readonly db: SupabaseClient,
    private readonly clinicId: string,
  ) {}

  async startCall(voiceModel: string, clientHash: string): Promise<string> {
    const { data, error } = await this.db
      .from("calls")
      .insert({ clinic_id: this.clinicId, voice_model: voiceModel, client_hash: clientHash })
      .select("id")
      .single();
    check(error, "start call");
    return data!.id as string;
  }

  /** The call never connected (token could not be minted, quota, ...). */
  async failCall(id: string, message: string): Promise<void> {
    const { error } = await this.db
      .from("calls")
      .update({ status: "failed", outcome: "none", end_reason: "error", error: message.slice(0, 500), ended_at: new Date().toISOString(), duration_s: 0 })
      .eq("id", id)
      .eq("status", "in_progress");
    check(error, "fail call");
  }

  /**
   * A browser that crashes or loses its connection never calls finalize. Calls still "in progress"
   * after the longest possible session are closed as incomplete so the portal does not show
   * phantom live calls.
   */
  async closeStaleCalls(startedBefore: Date): Promise<void> {
    const { error } = await this.db
      .from("calls")
      .update({ status: "incomplete", outcome: "none", end_reason: "timeout", ended_at: new Date().toISOString() })
      .eq("clinic_id", this.clinicId)
      .eq("status", "in_progress")
      .lt("started_at", startedBefore.toISOString());
    check(error, "close stale calls");
  }

  /**
   * Stamps ended_at only if the call is still open and unstamped, so exactly one of several
   * simultaneous finalize requests wins and the rest stop.
   */
  async claimForFinalize(id: string, now: Date): Promise<boolean> {
    const { data, error } = await this.db
      .from("calls")
      .update({ ended_at: now.toISOString() })
      .eq("id", id)
      .eq("status", "in_progress")
      .is("ended_at", null)
      .select("id");
    check(error, "claim call");
    return (data?.length ?? 0) === 1;
  }

  async downloadRecording(id: string): Promise<StoredRecording | null> {
    for (const mimeType of Object.keys(RECORDING_TYPES) as RecordingType[]) {
      const path = recordingPathFor(id, mimeType);
      const { data, error } = await this.db.storage.from(RECORDINGS_BUCKET).download(path);
      if (!error && data) return { data: Buffer.from(await data.arrayBuffer()), mimeType, path };
    }
    return null;
  }

  async countRecentCalls(clientHash: string, since: Date): Promise<number> {
    const { count, error } = await this.db
      .from("calls")
      .select("*", { count: "exact", head: true })
      .eq("client_hash", clientHash)
      .gte("started_at", since.toISOString());
    check(error, "count recent calls");
    return count ?? 0;
  }

  async countOpenCalls(startedAfter: Date): Promise<number> {
    const { count, error } = await this.db
      .from("calls")
      .select("*", { count: "exact", head: true })
      .eq("clinic_id", this.clinicId)
      .eq("status", "in_progress")
      .gte("started_at", startedAfter.toISOString());
    check(error, "count open calls");
    return count ?? 0;
  }

  async getCall(id: string) {
    const { data, error } = await this.db.from("calls").select("id, status, started_at, patient_id").eq("id", id).maybeSingle();
    check(error, "load call");
    return data ? { id: data.id as string, status: data.status as string, startedAt: new Date(data.started_at), patientId: data.patient_id as string | null } : null;
  }

  async listEvents(id: string) {
    const { data, error } = await this.db.from("call_events").select("type, payload").eq("call_id", id).order("id");
    check(error, "load events");
    return (data ?? []) as { type: string; payload: Record<string, unknown> }[];
  }

  async getPatient(id: string) {
    const { data, error } = await this.db.from("patients").select("full_name, phone_e164").eq("id", id).maybeSingle();
    check(error, "load patient");
    return data ? { fullName: data.full_name as string, phoneE164: data.phone_e164 as string } : null;
  }

  async saveTranscript(id: string, rows: TranscriptRow[]): Promise<void> {
    check((await this.db.from("transcript_turns").delete().eq("call_id", id).eq("source", "live")).error, "clear transcript");
    if (!rows.length) return;
    const { error } = await this.db.from("transcript_turns").insert(rows.map((row) => ({ ...row, call_id: id, source: "live" })));
    check(error, "save transcript");
  }

  async saveExtraction(id: string, row: ExtractionRow): Promise<void> {
    const { error } = await this.db.from("call_extractions").upsert({ ...row, call_id: id });
    check(error, "save extraction");
  }

  async finishCall(id: string, result: Parameters<CallStore["finishCall"]>[1]): Promise<void> {
    const { error } = await this.db
      .from("calls")
      .update({
        ended_at: result.endedAt.toISOString(),
        duration_s: result.durationS,
        status: result.status,
        outcome: result.outcome,
        intent: result.intent,
        summary_bn: result.summaryBn,
        summary_en: result.summaryEn,
        end_reason: result.endReason,
        recording_path: result.recordingPath,
        audio_verified: result.audioVerified,
      })
      .eq("id", id);
    check(error, "finish call");
  }

  /** A one-off URL the browser uploads the recording to, so audio never passes through our server. */
  async createRecordingUpload(id: string, type: RecordingType = "audio/webm"): Promise<{ path: string; signedUrl: string }> {
    const path = recordingPathFor(id, type);
    const { data, error } = await this.db.storage.from(RECORDINGS_BUCKET).createSignedUploadUrl(path, { upsert: true });
    if (error) throw new Error(`recording upload url: ${error.message}`);
    return { path, signedUrl: data.signedUrl };
  }
}

/**
 * Not a regular test: re-files calls that were finalized before re-transcription existed, using
 * their stored recordings. Run on demand:
 *   REFILE_SINCE=2026-11-15T03:40:00Z npx vitest run --config vitest.integration.config.mts tests/integration/refile.int.test.ts
 */
import { describe, expect, it } from "vitest";
import { extractWithGemini } from "@/lib/calls/llm";
import type { TranscriptRow } from "@/lib/calls/finalize";
import { supabaseAdmin } from "@/lib/supabase/admin";

const since = process.env.REFILE_SINCE;

describe.skipIf(!since)("re-file stored calls from their recordings", () => {
  it("re-transcribes caller turns and stores the corrected transcript", async () => {
    process.loadEnvFile(".env.local");
    const db = supabaseAdmin();
    const { data: calls } = await db.from("calls").select("id, started_at, recording_path").gte("started_at", since!).not("recording_path", "is", null).order("started_at");
    expect(calls?.length).toBeGreaterThan(0);

    for (const call of calls!) {
      const { data: rows } = await db.from("transcript_turns").select("id, seq, speaker, text_bn, text_en, text_raw, started_ms").eq("call_id", call.id).order("seq");
      const turns = rows!.map((r) => ({ ...r, text_bn: r.text_raw ?? r.text_bn, text_raw: null })) as (TranscriptRow & { id: number })[];
      const file = await db.storage.from("recordings").download(call.recording_path);
      const audio = { data: Buffer.from(await file.data!.arrayBuffer()), mimeType: "audio/webm" };
      const llm = await extractWithGemini(turns, new Date(call.started_at), audio);
      expect(llm.turns_bn).toHaveLength(turns.length);

      console.log(`\n=== ${call.started_at}`);
      let changed = 0;
      for (const [i, turn] of turns.entries()) {
        if (turn.speaker !== "caller") continue;
        const heard = llm.turns_bn[i]?.replace(/^\s*(agent|caller)\s*:\s*/i, "").trim();
        if (!heard || heard === turn.text_bn) continue;
        changed += 1;
        console.log(`  live : ${turn.text_bn}\n  audio: ${heard}`);
        await db.from("transcript_turns").update({ text_bn: heard, text_raw: turn.text_bn, text_en: llm.turns_en[i] ?? null }).eq("id", turn.id);
      }
      await db.from("calls").update({ audio_verified: changed > 0, summary_en: llm.summary_en, summary_bn: llm.summary_bn }).eq("id", call.id);
      console.log(`  -> ${changed} caller turns corrected | summary: ${llm.summary_en}`);
    }
  }, 180_000);
});

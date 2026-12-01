/**
 * Integration: the whole server side of one call, through the real route handlers, the real
 * database and the real models - everything except the microphone.
 *   session route -> tool route (check + book) -> recording url -> finalize route -> rows in Supabase
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as finalizeRoute } from "@/app/api/calls/[id]/finalize/route";
import { POST as recordingRoute } from "@/app/api/calls/[id]/recording/route";
import { POST as toolRoute } from "@/app/api/calls/[id]/tool/route";
import { POST as sessionRoute } from "@/app/api/voice/session/route";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { dhakaParts } from "@/lib/validation";

const PHONE = "01999000003";
const E164 = `+88${PHONE}`;
let db: SupabaseClient;
let callId = "";
let callToken = "";

function farMonday(): string {
  const d = new Date(Date.now() + 63 * 86_400_000);
  while (dhakaParts(d).weekday !== 1) d.setTime(d.getTime() + 86_400_000);
  return dhakaParts(d).date;
}
const DATE = farMonday();

const post = (handler: typeof toolRoute, path: string, body: unknown, token = callToken) =>
  handler(
    new Request(`http://localhost/api/calls/${callId}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-call-token": token },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: callId }) },
  );

beforeAll(async () => {
  process.loadEnvFile(".env.local");
  db = supabaseAdmin();
  await db.from("patients").delete().eq("phone_e164", E164);
});

afterAll(async () => {
  await db.from("patients").delete().eq("phone_e164", E164);
  if (callId) {
    await db.storage.from("recordings").remove([`calls/${callId}.webm`]);
    await db.from("calls").delete().eq("id", callId);
  }
});

describe("one call, server side, end to end", () => {
  it("starts a call: a call row exists and the browser gets tokens, not keys", async () => {
    const res = await sessionRoute(new Request("http://localhost/api/voice/session", { method: "POST", headers: { "x-forwarded-for": "192.0.2.10" } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    callId = body.callId;
    callToken = body.callToken;
    expect(body.token).toMatch(/^auth_tokens\//);
    expect(JSON.stringify(body)).not.toContain(process.env.GEMINI_API_KEY);

    const { data } = await db.from("calls").select("status, voice_model").eq("id", callId).single();
    expect(data).toEqual({ status: "in_progress", voice_model: "gemini-3.1-flash-live-preview" });
  });

  it("refuses tool calls without this call's token", async () => {
    expect((await post(toolRoute, "tool", { name: "check_availability", args: { date: DATE } }, "00ff")).status).toBe(401);
  });

  it("checks availability and books through the tool route", async () => {
    const check = await (await post(toolRoute, "tool", { name: "check_availability", args: { date: DATE, time: "11:00" } })).json();
    expect(check).toMatchObject({ ok: true, requested_time_available: true });

    const booked = await (
      await post(toolRoute, "tool", {
        name: "book_appointment",
        args: { patient_name: "সাদিয়া ইসলাম", phone: PHONE, date: DATE, time: "11:00", doctor_id: check.slots[0].doctor_id, service: "consultation", reason: "চেক-আপ", caller_confirmed: true },
      })
    ).json();
    expect(booked).toMatchObject({ ok: true, time_spoken: "সকাল ১১টা", fee_bdt: 500 });
  });

  it("hands out a signed upload URL that accepts the recording", async () => {
    const { signedUrl, path } = await (await post(recordingRoute, "recording", {})).json();
    expect(path).toBe(`calls/${callId}.webm`);
    const upload = await fetch(signedUrl, { method: "PUT", headers: { "content-type": "audio/webm" }, body: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]) });
    expect(upload.ok).toBe(true);
  });

  it("finalizes: transcript, validated extraction, status and summary are stored", async () => {
    const turns = [
      { speaker: "agent", text: "আসসালামু আলাইকুম, ঢাকা ডেন্টাল কেয়ার থেকে মিতু বলছি। কীভাবে সাহায্য করতে পারি?", startedMs: 300 },
      { speaker: "caller", text: "আমি একটা চেক-আপের appointment নিতে চাই।", startedMs: 6000 },
      { speaker: "agent", text: "জি অবশ্যই। আপনার নামটা বলবেন?", startedMs: 9000 },
      { speaker: "caller", text: "সাদিয়া ইসলাম।", startedMs: 12000 },
      { speaker: "agent", text: "সাদিয়া ইসলাম, ঠিক আছে। আপনার ফোন নম্বরটা?", startedMs: 14000 },
      { speaker: "caller", text: "জিরো ওয়ান নাইন নাইন নাইন, জিরো জিরো জিরো, জিরো জিরো থ্রি।", startedMs: 18000 },
      { speaker: "agent", text: "শূন্য এক নয় নয় নয় শূন্য শূন্য শূন্য শূন্য শূন্য তিন, ঠিক আছে?", startedMs: 24000 },
      { speaker: "caller", text: "জি ঠিক আছে। সোমবার সকাল এগারোটায় হলে ভালো।", startedMs: 30000 },
      { speaker: "agent", text: "সোমবার সকাল ১১টায় আপনার অ্যাপয়েন্টমেন্ট confirm করা হলো। ভালো থাকবেন।", startedMs: 36000 },
    ];
    const res = await post(finalizeRoute, "finalize", { endReason: "caller_hangup", hasRecording: true, turns });
    expect(await res.json()).toEqual({ ok: true, status: "booked", outcome: "booked" });

    const { data: call } = await db
      .from("calls")
      .select("status, outcome, intent, duration_s, ended_at, summary_bn, summary_en, recording_path, patients(full_name, phone_e164)")
      .eq("id", callId)
      .single();
    expect(call).toMatchObject({
      status: "booked",
      outcome: "booked",
      recording_path: `calls/${callId}.webm`,
      patients: { full_name: "সাদিয়া ইসলাম", phone_e164: E164 },
    });
    expect(call?.ended_at).toBeTruthy();
    // The summary and intent come from the language model; they must be present and bilingual.
    expect(call?.intent).toBe("book");
    expect(call?.summary_bn).toMatch(/[ঀ-৿]/);
    expect(call?.summary_en).toMatch(/[a-z]/i);

    const { data: saved } = await db.from("transcript_turns").select("seq, speaker, text_bn, text_en, started_ms").eq("call_id", callId).order("seq");
    expect(saved).toHaveLength(turns.length);
    expect(saved?.[1]).toMatchObject({ seq: 1, speaker: "caller" });
    // Timestamps from the browser are clamped to the real length of the call (this test call lasts seconds).
    expect(saved?.every((t) => t.started_ms >= 0 && t.started_ms <= (call?.duration_s ?? 0) * 1000 + 1000)).toBe(true);
    expect(saved?.every((t) => typeof t.text_en === "string" && t.text_en.length > 0)).toBe(true);

    const { data: extraction } = await db.from("call_extractions").select("*").eq("call_id", callId).single();
    expect(extraction).toMatchObject({ patient_name: "সাদিয়া ইসলাম", phone_e164: E164, preferred_date: DATE, preferred_time: "11:00:00" });
    expect(extraction?.validation).toMatchObject({ phone: { ok: true, source: "tool" }, name: { ok: true, source: "tool" } });
    console.log("summary:", call?.summary_en, "| name_en:", extraction?.patient_name_en, "| reason:", extraction?.reason_for_visit);
  }, 60_000);

  it("does not let a finished call be written to again", async () => {
    expect((await post(toolRoute, "tool", { name: "check_availability", args: { date: DATE } })).status).toBe(409);
    expect(await (await post(finalizeRoute, "finalize", { turns: [] })).json()).toMatchObject({ ok: true, alreadyFinal: true });
  });
});

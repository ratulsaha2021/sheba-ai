"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { callerName, callerPhone, formatDhaka, formatDuration, formatOffset, OUTCOME_LABELS, STATUS_LABELS, STATUS_STYLES } from "@/features/portal/format";
import { StatusBadge } from "@/features/portal/PortalShell";
import { supabaseBrowser } from "@/lib/supabase/browser";

type FieldCheck = { ok: boolean; source: "tool" | "transcript"; reason?: string };

interface CallDetail {
  id: string;
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  status: string;
  outcome: string | null;
  intent: string | null;
  summary_bn: string | null;
  summary_en: string | null;
  recording_path: string | null;
  audio_verified: boolean;
  voice_model: string | null;
  end_reason: string | null;
  error: string | null;
  patients: { id: string; full_name: string; phone_e164: string } | null;
  call_extractions: {
    patient_name: string | null;
    patient_name_en: string | null;
    phone_raw: string | null;
    phone_e164: string | null;
    reason_for_visit: string | null;
    preferred_date: string | null;
    preferred_time: string | null;
    notes: string | null;
    model: string | null;
    validation: { name?: FieldCheck; phone?: FieldCheck; preferred_datetime?: FieldCheck };
    doctors: { name_bn: string; name_en: string } | null;
  } | null;
}
interface TurnRow { seq: number; speaker: "agent" | "caller"; text_bn: string; text_en: string | null; text_raw: string | null; started_ms: number | null }
interface EventRow { id: number; type: string; payload: Record<string, unknown>; at: string }
interface AppointmentRow { id: string; starts_at: string; status: string; reason: string | null; doctors: { name_bn: string; name_en: string } | null; services: { name_en: string; fee_bdt: number | null } | null }
interface CallbackRow { id: string; reason: string; status: string; phone_e164: string | null }

const REASONS: Record<string, string> = {
  too_short: "too few digits",
  too_long: "too many digits",
  bad_prefix: "not a Bangladeshi mobile prefix",
  empty: "not given",
  missing: "not given",
  bad_date: "not a real date",
  bad_time: "not a valid time",
  has_digits: "contains digits",
};

function Validation({ check }: { check?: FieldCheck }) {
  if (!check) return null;
  const detail = check.ok
    ? check.source === "tool" ? "Validated when booking" : "Validated from transcript"
    : `Not valid: ${REASONS[check.reason ?? ""] ?? check.reason ?? "unknown"}`;
  return (
    <span className={`ml-2 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${check.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-200"}`}>
      {check.ok ? "✓" : "!"} {detail}
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-b border-line/70 py-2.5 last:border-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 font-bangla">{children}</dd>
    </div>
  );
}

function Card({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-white p-4 sm:p-5">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const EVENT_LABELS: Record<string, string> = {
  tool_call: "Tool call",
  appointment_booked: "Appointment booked",
  appointment_rescheduled: "Appointment rescheduled",
  appointment_cancelled: "Appointment cancelled",
  callback_requested: "Callback requested",
  agent_ended_call: "Agent ended the call",
};

export default function CallDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [call, setCall] = useState<CallDetail | null>(null);
  const [turns, setTurns] = useState<TurnRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [appointments, setAppointments] = useState<AppointmentRow[]>([]);
  const [callbacks, setCallbacks] = useState<CallbackRow[]>([]);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [showEnglish, setShowEnglish] = useState(true);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");

  useEffect(() => {
    const db = supabaseBrowser();
    let cancelled = false;
    void (async () => {
      const [callRes, turnRes, eventRes, apptRes, cbRes] = await Promise.all([
        db.from("calls").select("*, patients(id, full_name, phone_e164), call_extractions(*, doctors(name_bn, name_en))").eq("id", id).maybeSingle(),
        db.from("transcript_turns").select("seq, speaker, text_bn, text_en, text_raw, started_ms").eq("call_id", id).order("seq"),
        db.from("call_events").select("id, type, payload, at").eq("call_id", id).order("id"),
        db.from("appointments").select("id, starts_at, status, reason, doctors(name_bn, name_en), services(name_en, fee_bdt)").eq("call_id", id),
        db.from("callbacks").select("id, reason, status, phone_e164").eq("call_id", id),
      ]);
      if (cancelled) return;
      if (!callRes.data) return setState("missing");
      const detail = callRes.data as unknown as CallDetail;
      setCall(detail);
      setTurns((turnRes.data ?? []) as TurnRow[]);
      setEvents((eventRes.data ?? []) as EventRow[]);
      setAppointments((apptRes.data ?? []) as unknown as AppointmentRow[]);
      setCallbacks((cbRes.data ?? []) as CallbackRow[]);
      setState("ready");
      if (detail.recording_path) {
        // The bucket is private; a signed URL lets this signed-in staff member listen for an hour.
        const { data } = await db.storage.from("recordings").createSignedUrl(detail.recording_path, 3600);
        if (!cancelled) setRecordingUrl(data?.signedUrl ?? null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (state === "loading") return <p className="py-16 text-center text-sm text-muted">Loading call…</p>;
  if (state === "missing" || !call) {
    return (
      <div className="py-16 text-center">
        <p className="text-muted">This call could not be found.</p>
        <Link href="/portal" className="mt-3 inline-block underline underline-offset-4">Back to calls</Link>
      </div>
    );
  }

  const when = formatDhaka(call.started_at);
  const x = call.call_extractions;
  const hasEnglish = turns.some((t) => t.text_en);

  return (
    <div className="space-y-5">
      <div>
        <Link href="/portal" className="text-sm text-muted hover:text-ink">← All calls</Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-bangla text-2xl font-semibold tracking-tight">{callerName(call)}</h1>
            <p className="text-sm text-muted">
              <span className="tabular-nums">{callerPhone(call)}</span> · {when.date}, {when.time} (Bangladesh time) · {formatDuration(call.duration_s)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={call.status} label={STATUS_LABELS} styles={STATUS_STYLES} />
            {call.outcome && call.outcome !== "none" && <span className="text-sm text-muted">{OUTCOME_LABELS[call.outcome] ?? call.outcome}</span>}
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card title="Summary">
            {call.summary_en || call.summary_bn ? (
              <>
                {call.summary_en && <p>{call.summary_en}</p>}
                {call.summary_bn && <p className="mt-2 font-bangla text-muted">{call.summary_bn}</p>}
              </>
            ) : (
              <p className="text-sm text-muted">No summary was produced for this call.</p>
            )}
          </Card>

          <Card title="Captured details">
            <dl>
              <Field label="Patient name">
                {x?.patient_name ?? "—"}
                {x?.patient_name_en && <span className="text-muted"> ({x.patient_name_en})</span>}
                <Validation check={x?.validation?.name} />
              </Field>
              <Field label="Phone">
                <span className="tabular-nums">{x?.phone_e164 ?? x?.phone_raw ?? "—"}</span>
                <Validation check={x?.validation?.phone} />
                {x?.phone_raw && x.phone_raw !== x.phone_e164 && <div className="text-xs text-muted">As heard: {x.phone_raw}</div>}
              </Field>
              <Field label="Reason for visit">{x?.reason_for_visit ?? "—"}</Field>
              <Field label="Preferred date and time">
                {x?.preferred_date ? `${x.preferred_date}${x.preferred_time ? `, ${x.preferred_time.slice(0, 5)}` : ""}` : "—"}
                <Validation check={x?.validation?.preferred_datetime} />
              </Field>
              {x?.doctors && <Field label="Doctor">{x.doctors.name_bn} <span className="text-muted">({x.doctors.name_en})</span></Field>}
              <Field label="Outcome">{call.outcome ? OUTCOME_LABELS[call.outcome] ?? call.outcome : "—"}</Field>
              {x?.notes && <Field label="Notes">{x.notes}</Field>}
            </dl>
          </Card>

          {appointments.map((a) => {
            const slot = formatDhaka(a.starts_at);
            return (
              <Card key={a.id} title="Appointment" aside={<span className="text-xs capitalize text-muted">{a.status}</span>}>
                <p className="font-medium">{slot.date}, {slot.time}</p>
                <p className="font-bangla text-sm text-muted">
                  {a.doctors?.name_bn}{a.services ? ` · ${a.services.name_en}${a.services.fee_bdt != null ? ` · ৳${a.services.fee_bdt}` : ""}` : ""}
                </p>
                {a.reason && <p className="mt-1 font-bangla text-sm">{a.reason}</p>}
              </Card>
            );
          })}

          {callbacks.map((c) => (
            <Card key={c.id} title="Callback request" aside={<span className="text-xs capitalize text-muted">{c.status}</span>}>
              <p className="font-bangla">{c.reason}</p>
              <Link href="/portal/callbacks" className="mt-2 inline-block text-sm underline underline-offset-4">Open callbacks</Link>
            </Card>
          ))}

          {call.recording_path && (
            <Card title="Recording">
              {recordingUrl ? <audio controls preload="none" src={recordingUrl} className="w-full" /> : <p className="text-sm text-muted">Preparing recording…</p>}
              <p className="mt-2 break-all text-xs text-muted">Private bucket: recordings/{call.recording_path}</p>
            </Card>
          )}

          <Card title="Record">
            <dl className="space-y-1 text-xs text-muted">
              <div className="flex justify-between gap-3"><dt>Call id</dt><dd className="break-all font-mono">{call.id}</dd></div>
              <div className="flex justify-between gap-3"><dt>Voice model</dt><dd className="font-mono">{call.voice_model ?? "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt>Extraction model</dt><dd className="font-mono">{x?.model ?? "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt>Ended by</dt><dd>{call.end_reason?.replace("_", " ") ?? "—"}</dd></div>
              {call.error && <div className="pt-1 text-red-700">{call.error}</div>}
            </dl>
          </Card>
        </div>

        <div className="space-y-5">
          <Card
            title={`Transcript · ${turns.length} turns`}
            aside={
              hasEnglish && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
                  <input type="checkbox" checked={showEnglish} onChange={(e) => setShowEnglish(e.target.checked)} className="accent-ink" />
                  Show English
                </label>
              )
            }
          >
            {turns.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">Nothing was said on this call.</p>
            ) : (
              <ol className="space-y-3">
                {turns.map((turn) => (
                  <li key={turn.seq} className="grid grid-cols-[3.2rem_1fr] gap-3">
                    <span className="pt-1 text-xs tabular-nums text-muted">{formatOffset(turn.started_ms ?? 0)}</span>
                    <div>
                      <span className={`text-xs font-semibold ${turn.speaker === "agent" ? "text-indigo-700" : "text-emerald-700"}`}>
                        {turn.speaker === "agent" ? "Agent (Mitu)" : "Caller"}
                      </span>
                      <p className="font-bangla leading-relaxed">{turn.text_bn}</p>
                      {showEnglish && turn.text_en && <p className="text-sm text-muted">{turn.text_en}</p>}
                      {turn.text_raw && (
                        <details className="mt-0.5 text-xs text-muted">
                          <summary className="cursor-pointer select-none">Corrected from the recording</summary>
                          <span className="font-bangla">Live speech-to-text heard: {turn.text_raw}</span>
                        </details>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <p className={`mt-4 border-t border-line pt-3 text-xs ${call.audio_verified ? "text-emerald-800" : "text-muted"}`}>
              {call.audio_verified
                ? "Caller lines were checked against the call recording after the call and corrected where the live speech-to-text was wrong."
                : call.recording_path
                  ? "Caller lines are live speech-to-text; the recording agreed with them or could not be used. The captured details on the left are checked separately."
                  : "No recording reached the server for this call, so the transcript comes only from the caller's browser and could not be checked against audio."}
            </p>
          </Card>

          <Card title="What the agent did">
            {events.length === 0 ? (
              <p className="text-sm text-muted">The agent did not need any tools on this call.</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {events.map((event) => {
                  const p = event.payload;
                  const isTool = event.type === "tool_call";
                  return (
                    <li key={event.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="tabular-nums text-xs text-muted">{formatDhaka(event.at).time}</span>
                      <span className="font-medium">{isTool ? String(p.name) : EVENT_LABELS[event.type] ?? event.type}</span>
                      {isTool && (
                        <span className={`rounded-full px-2 py-0.5 text-[11px] ${p.ok ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}>
                          {p.ok ? "ok" : String(p.error ?? "failed")}
                        </span>
                      )}
                      {isTool && <code className="w-full break-all font-mono text-xs text-muted">{JSON.stringify(p.args)}</code>}
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

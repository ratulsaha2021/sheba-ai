"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  callerName,
  callerPhone,
  filterCalls,
  formatDhaka,
  formatDuration,
  OUTCOME_LABELS,
  STATUS_LABELS,
  STATUS_STYLES,
  type CallListItem,
} from "@/features/portal/format";
import { StatusBadge } from "@/features/portal/PortalShell";
import { useLiveRows } from "@/features/portal/useLiveRows";
import { supabaseBrowser } from "@/lib/supabase/browser";

const COLUMNS =
  "id, started_at, duration_s, status, outcome, summary_en, patients(full_name, phone_e164), call_extractions(patient_name, patient_name_en, phone_e164, phone_raw, reason_for_visit)";

// A call made on the landing page shows up here without reloading: useLiveRows re-runs this query
// whenever the calls table changes.
/** The newest calls; search and filters apply to these. A clinic past this volume needs server-side search. */
const PAGE_SIZE = 1000;

async function fetchCalls() {
  const { data, error } = await supabaseBrowser().from("calls").select(COLUMNS).order("started_at", { ascending: false }).limit(PAGE_SIZE);
  return { data: data as unknown as CallListItem[] | null, error: error?.message ?? null };
}

export default function CallsPage() {
  const { rows: calls, error } = useLiveRows<CallListItem>("calls", fetchCalls);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const visible = useMemo(() => filterCalls(calls ?? [], { query, status, from, to }), [calls, query, status, from, to]);
  const counts = useMemo(() => {
    const all = calls ?? [];
    return {
      total: all.length,
      booked: all.filter((c) => c.status === "booked").length,
      followUp: all.filter((c) => c.status === "follow_up_needed").length,
      enquiry: all.filter((c) => c.status === "enquiry").length,
    };
  }, [calls]);
  const filtered = Boolean(query || status || from || to);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Calls</h1>
          <p className="text-sm text-muted">Every call the Bangla caller has handled. Times are Bangladesh time.</p>
        </div>
        <span className="inline-flex items-center gap-2 text-xs text-muted">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" /> Updates live
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Total calls", counts.total],
          ["Booked", counts.booked],
          ["Follow-up needed", counts.followUp],
          ["Enquiries", counts.enquiry],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-line bg-white px-4 py-3">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{calls ? value : "–"}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-white p-3">
        <label className="min-w-[14rem] flex-1 text-xs text-muted">
          Search
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, phone, reason or summary"
            className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-sm text-ink outline-none focus:border-ink"
          />
        </label>
        <label className="text-xs text-muted">
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="mt-1 block rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-ink">
            <option value="">All statuses</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 block rounded-xl border border-line px-3 py-2 text-sm text-ink outline-none focus:border-ink" />
        </label>
        <label className="text-xs text-muted">
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 block rounded-xl border border-line px-3 py-2 text-sm text-ink outline-none focus:border-ink" />
        </label>
        {filtered && (
          <button type="button" className="btn-secondary !py-2" onClick={() => { setQuery(""); setStatus(""); setFrom(""); setTo(""); }}>
            Clear
          </button>
        )}
      </div>

      {error && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">Could not load calls: {error}</p>}

      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-[46rem] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Time</th>
              <th className="px-4 py-3 font-medium">Caller</th>
              <th className="px-4 py-3 font-medium">Duration</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Outcome</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((call) => {
              const when = formatDhaka(call.started_at);
              return (
                <tr key={call.id} className="relative border-b border-line/70 last:border-0 hover:bg-surface/70">
                  <td className="whitespace-nowrap px-4 py-3">{when.date}</td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted">{when.time}</td>
                  <td className="px-4 py-3">
                    <Link href={`/portal/calls/${call.id}`} className="font-medium font-bangla after:absolute after:inset-0">
                      {callerName(call)}
                    </Link>
                    <div className="text-xs tabular-nums text-muted">{callerPhone(call)}</div>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{formatDuration(call.duration_s)}</td>
                  <td className="px-4 py-3"><StatusBadge status={call.status} label={STATUS_LABELS} styles={STATUS_STYLES} /></td>
                  <td className="max-w-[18rem] px-4 py-3 text-muted">
                    <div className="text-ink">{call.outcome ? OUTCOME_LABELS[call.outcome] ?? call.outcome : "—"}</div>
                    {call.summary_en && <div className="truncate text-xs">{call.summary_en}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {calls && visible.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-muted">
            {filtered ? "No calls match these filters." : "No calls yet. Make one from the landing page and it will appear here."}
          </p>
        )}
        {!calls && !error && <p className="px-4 py-10 text-center text-sm text-muted">Loading calls…</p>}
      </div>
      {calls && <p className="text-xs text-muted">Showing {visible.length} of {calls.length} calls{calls.length >= PAGE_SIZE ? " (latest only)" : ""}.</p>}
    </div>
  );
}

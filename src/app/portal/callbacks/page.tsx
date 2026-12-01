"use client";

import Link from "next/link";
import { useState } from "react";
import { formatDhaka } from "@/features/portal/format";
import { useLiveRows } from "@/features/portal/useLiveRows";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { formatBdPhone } from "@/lib/validation";

interface Row {
  id: string;
  reason: string;
  status: "open" | "done";
  phone_e164: string | null;
  created_at: string;
  call_id: string | null;
  patients: { full_name: string } | null;
}

async function fetchCallbacks() {
  const { data, error } = await supabaseBrowser()
    .from("callbacks")
    .select("id, reason, status, phone_e164, created_at, call_id, patients(full_name)")
    .order("created_at", { ascending: false })
    .limit(300);
  return { data: data as unknown as Row[] | null, error: error?.message ?? null };
}

export default function CallbacksPage() {
  const { rows, setRows, reload } = useLiveRows<Row>("callbacks", fetchCallbacks);
  const [error, setError] = useState<string | null>(null);

  async function setStatus(row: Row, status: Row["status"]) {
    setError(null);
    setRows((current) => current?.map((r) => (r.id === row.id ? { ...r, status } : r)) ?? null);
    const { error: updateError } = await supabaseBrowser().from("callbacks").update({ status }).eq("id", row.id);
    if (updateError) {
      setError("That change could not be saved. Please try again.");
      reload();
    }
  }

  const open = (rows ?? []).filter((r) => r.status === "open");
  const done = (rows ?? []).filter((r) => r.status === "done");

  const list = (items: Row[]) => (
    <ul className="space-y-3">
      {items.map((row) => {
        const when = formatDhaka(row.created_at);
        return (
          <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-line bg-white p-4">
            <div className="min-w-0 flex-1">
              <p className="font-medium font-bangla">
                {row.patients?.full_name ?? "Unknown caller"}
                {row.phone_e164 && (
                  <a href={`tel:${row.phone_e164}`} className="ml-2 font-sans text-sm font-normal tabular-nums text-indigo-700 underline underline-offset-4">
                    {formatBdPhone(row.phone_e164.replace(/^\+88/, ""))}
                  </a>
                )}
              </p>
              <p className="mt-1 font-bangla">{row.reason}</p>
              <p className="mt-1 text-xs text-muted">
                Requested {when.date}, {when.time}
                {row.call_id && <> · <Link href={`/portal/calls/${row.call_id}`} className="underline underline-offset-4">View call</Link></>}
              </p>
            </div>
            <button type="button" className="btn-secondary !py-2" onClick={() => void setStatus(row, row.status === "open" ? "done" : "open")}>
              {row.status === "open" ? "Mark as done" : "Reopen"}
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Callbacks</h1>
        <p className="text-sm text-muted">Requests the caller handed over to a person: medical questions, complaints and anything it could not answer.</p>
      </div>
      {error && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {!rows && <p className="py-10 text-center text-sm text-muted">Loading callbacks…</p>}
      {rows && (
        <>
          <section>
            <h2 className="mb-2 text-sm font-semibold">To call back · {open.length}</h2>
            {open.length ? list(open) : <p className="rounded-2xl border border-line bg-white px-4 py-8 text-center text-sm text-muted">Nothing waiting. All caught up.</p>}
          </section>
          {done.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-semibold text-muted">Done · {done.length}</h2>
              <div className="opacity-70">{list(done)}</div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { formatDhaka } from "@/features/portal/format";
import { useLiveRows } from "@/features/portal/useLiveRows";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { formatBdPhone } from "@/lib/validation";

interface Row {
  id: string;
  starts_at: string;
  status: string;
  reason: string | null;
  call_id: string | null;
  patients: { full_name: string; phone_e164: string } | null;
  doctors: { name_bn: string; name_en: string } | null;
  services: { name_en: string; fee_bdt: number | null } | null;
}

const STYLES: Record<string, string> = {
  booked: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  cancelled: "bg-zinc-100 text-zinc-600 ring-zinc-200",
  completed: "bg-indigo-50 text-indigo-800 ring-indigo-200",
};

async function fetchAppointments() {
  const { data, error } = await supabaseBrowser()
    .from("appointments")
    .select("id, starts_at, status, reason, call_id, patients(full_name, phone_e164), doctors(name_bn, name_en), services(name_en, fee_bdt)")
    .order("starts_at")
    .limit(300);
  return { data: data as unknown as Row[] | null, error: error?.message ?? null };
}

export default function AppointmentsPage() {
  const { rows } = useLiveRows<Row>("appointments", fetchAppointments);
  const [showPast, setShowPast] = useState(false);

  const [now] = useState(() => Date.now());
  const visible = (rows ?? []).filter((r) => showPast || (r.status === "booked" && new Date(r.starts_at).getTime() >= now - 3_600_000));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Appointments</h1>
          <p className="text-sm text-muted">Bookings made by the caller. One doctor can hold only one booking per slot.</p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} className="accent-ink" />
          Include past and cancelled
        </label>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">Patient</th>
              <th className="px-4 py-3 font-medium">Doctor</th>
              <th className="px-4 py-3 font-medium">Service</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Source</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const when = formatDhaka(row.starts_at);
              return (
                <tr key={row.id} className="border-b border-line/70 last:border-0">
                  <td className="whitespace-nowrap px-4 py-3"><div>{when.date}</div><div className="tabular-nums text-muted">{when.time}</div></td>
                  <td className="px-4 py-3">
                    <div className="font-medium font-bangla">{row.patients?.full_name ?? "—"}</div>
                    <div className="text-xs tabular-nums text-muted">{row.patients ? formatBdPhone(row.patients.phone_e164.replace(/^\+88/, "")) : ""}</div>
                  </td>
                  <td className="px-4 py-3 font-bangla">{row.doctors?.name_bn ?? "—"}</td>
                  <td className="px-4 py-3">
                    <div>{row.services?.name_en ?? "—"}</div>
                    {row.reason && <div className="font-bangla text-xs text-muted">{row.reason}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${STYLES[row.status] ?? ""}`}>{row.status}</span>
                  </td>
                  <td className="px-4 py-3">
                    {row.call_id ? <Link href={`/portal/calls/${row.call_id}`} className="underline underline-offset-4">View call</Link> : <span className="text-muted">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows && visible.length === 0 && <p className="px-4 py-10 text-center text-sm text-muted">No upcoming appointments.</p>}
        {!rows && <p className="px-4 py-10 text-center text-sm text-muted">Loading appointments…</p>}
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";

const TABLES: { name: string; group: "Call data" | "Clinic reference data"; purpose: string; fields: string; relations: string }[] = [
  { name: "calls", group: "Call data", purpose: "One row per call.", fields: "id, started_at, ended_at, duration_s, status, outcome, intent, summary_bn, summary_en, recording_path, voice_model, end_reason", relations: "→ clinics, → patients" },
  { name: "transcript_turns", group: "Call data", purpose: "The full transcript, one row per speaker turn.", fields: "call_id, seq, speaker, text_bn, text_en, started_ms, source", relations: "→ calls" },
  { name: "call_extractions", group: "Call data", purpose: "Structured fields for a call, each with a validation flag.", fields: "call_id, patient_name, patient_name_en, phone_raw, phone_e164, reason_for_visit, preferred_date, preferred_time, preferred_datetime, validation", relations: "1:1 calls, → doctors" },
  { name: "call_events", group: "Call data", purpose: "Audit trail: every tool the agent called, with arguments and result.", fields: "call_id, type, payload, at", relations: "→ calls" },
  { name: "patients", group: "Call data", purpose: "The person behind the calls. One row per phone number.", fields: "id, full_name, full_name_en, phone_e164, created_at", relations: "→ clinics" },
  { name: "appointments", group: "Call data", purpose: "Bookings. A unique index stops two bookings for one doctor and slot.", fields: "id, patient_id, doctor_id, service_id, call_id, starts_at, status, reason", relations: "→ patients, → doctors, → services, → calls" },
  { name: "callbacks", group: "Call data", purpose: "Requests handed to a person, with the reason.", fields: "id, call_id, patient_id, phone_e164, reason, status", relations: "→ calls, → patients" },
  { name: "clinics", group: "Clinic reference data", purpose: "The clinic, its address, directions and opening hours.", fields: "id, name_bn, name_en, address_bn, directions_bn, opening_hours", relations: "" },
  { name: "doctors", group: "Clinic reference data", purpose: "Doctors the caller can book.", fields: "id, name_bn, name_en, specialty_bn, active", relations: "→ clinics" },
  { name: "doctor_schedules", group: "Clinic reference data", purpose: "Weekly timetable. Free slots are this minus booked appointments.", fields: "doctor_id, weekday, start_time, end_time, slot_minutes", relations: "→ doctors" },
  { name: "services", group: "Clinic reference data", purpose: "Services, fees and how to prepare.", fields: "id, code, name_bn, name_en, fee_bdt, duration_min, prep_bn", relations: "→ clinics" },
  { name: "faqs", group: "Clinic reference data", purpose: "Answers the caller is allowed to give.", fields: "topic, question_bn, answer_bn", relations: "→ clinics" },
];

const FLOW = [
  ["Call starts", "The server creates the calls row and gives the browser a single-use voice token. API keys never reach the browser."],
  ["During the call", "When the agent checks a slot or books, the request goes to the server, which validates the phone, name and slot, writes to the database and records the action in call_events."],
  ["Call ends", "The browser uploads the recording straight to private storage and sends the transcript to the server."],
  ["Filing", "A language model reads the transcript for a summary and the caller's details. Code then validates each field. Facts confirmed by a booking tool override what the transcript model heard."],
  ["Portal", "Staff read the data after signing in. Row-level security in the database blocks everyone else."],
];

export default function DataModelPage() {
  const [counts, setCounts] = useState<Record<string, number | null>>({});

  useEffect(() => {
    const db = supabaseBrowser();
    void Promise.all(
      TABLES.map(async (table) => {
        const { count } = await db.from(table.name).select("*", { count: "exact", head: true });
        return [table.name, count ?? null] as const;
      }),
    ).then((entries) => setCounts(Object.fromEntries(entries)));
  }, []);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Data model</h1>
        <p className="max-w-3xl text-sm text-muted">
          How call data is organised, structured and stored. Postgres on Supabase in Singapore (ap-southeast-1), the closest region to
          Bangladesh. Recordings sit in a private storage bucket in the same project. Row counts below are live.
        </p>
      </div>

      <section>
        <h2 className="mb-3 text-sm font-semibold">How a call becomes data</h2>
        <ol className="grid gap-3 md:grid-cols-5">
          {FLOW.map(([title, body], i) => (
            <li key={title} className="rounded-2xl border border-line bg-white p-4">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-ink text-xs text-white">{i + 1}</span>
              <h3 className="mt-2 text-sm font-semibold">{title}</h3>
              <p className="mt-1 text-xs text-muted">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      {(["Call data", "Clinic reference data"] as const).map((group) => (
        <section key={group}>
          <h2 className="mb-1 text-sm font-semibold">{group}</h2>
          <p className="mb-3 text-xs text-muted">
            {group === "Call data" ? "Written by the caller as calls happen." : "Maintained by the clinic. The caller reads it and cannot change it."}
          </p>
          <div className="overflow-x-auto rounded-2xl border border-line bg-white">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Table</th>
                  <th className="px-4 py-3 font-medium">Purpose</th>
                  <th className="px-4 py-3 font-medium">Fields</th>
                  <th className="px-4 py-3 font-medium">Links</th>
                  <th className="px-4 py-3 text-right font-medium">Rows</th>
                </tr>
              </thead>
              <tbody>
                {TABLES.filter((t) => t.group === group).map((table) => (
                  <tr key={table.name} className="border-b border-line/70 align-top last:border-0">
                    <td className="px-4 py-3 font-mono text-[13px] font-medium">{table.name}</td>
                    <td className="max-w-[16rem] px-4 py-3">{table.purpose}</td>
                    <td className="max-w-[22rem] px-4 py-3 font-mono text-xs text-muted">{table.fields}</td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">{table.relations || "—"}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{counts[table.name] ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      <section className="grid gap-3 md:grid-cols-3">
        {[
          ["Phone numbers", "Bangla digits (০-৯) are converted to ASCII, then +880 / 880 / 0088 prefixes are normalised. A number must be 01, an operator digit 3-9 and 8 more digits. It is stored as +8801XXXXXXXXX, and the database enforces the same pattern."],
          ["Dates and times", "The agent turns phrases like আগামী রবিবার সন্ধ্যা into a date and time. Code checks it is a real calendar date, in the future, within 90 days and inside the doctor's timetable. Everything is stored in UTC and shown in Bangladesh time."],
          ["Names", "Stored as spoken, in Bangla script, with a romanised version for search. Values with digits or no letters are rejected rather than stored as a name."],
        ].map(([title, body]) => (
          <div key={title} className="rounded-2xl border border-line bg-white p-4">
            <h3 className="text-sm font-semibold">How we validate {title.toLowerCase()}</h3>
            <p className="mt-1 text-sm text-muted">{body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

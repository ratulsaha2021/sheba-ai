-- Sheba AI: schema for the Bangla voice receptionist demo.
-- Layers: reference data (clinic, doctors, services, schedules, FAQs) that the agent reads through tools,
-- and call data (calls, transcript, extraction, appointments, callbacks, events) that the agent writes.

create extension if not exists pgcrypto;

create type call_status as enum ('in_progress', 'booked', 'enquiry', 'follow_up_needed', 'incomplete', 'failed');
create type call_intent as enum ('book', 'reschedule', 'cancel', 'enquiry', 'other');
create type speaker as enum ('agent', 'caller');
create type transcript_source as enum ('live', 'post_call');
create type appointment_status as enum ('booked', 'cancelled', 'completed');
create type callback_status as enum ('open', 'done');

-- ---------- Reference data ----------

create table clinics (
  id            uuid primary key default gen_random_uuid(),
  name_bn       text not null,
  name_en       text not null,
  phone         text,
  address_bn    text,
  address_en    text,
  directions_bn text,
  timezone      text not null default 'Asia/Dhaka',
  -- { "0": {"open":"10:00","close":"21:00"}, ..., "5": null }  keyed by weekday, 0 = Sunday, null = closed
  opening_hours jsonb not null,
  created_at    timestamptz not null default now()
);

create table doctors (
  id           uuid primary key default gen_random_uuid(),
  clinic_id    uuid not null references clinics(id) on delete cascade,
  name_bn      text not null,
  name_en      text not null,
  specialty_bn text,
  specialty_en text,
  active       boolean not null default true
);

create table services (
  id           uuid primary key default gen_random_uuid(),
  clinic_id    uuid not null references clinics(id) on delete cascade,
  code         text not null,
  name_bn      text not null,
  name_en      text not null,
  fee_bdt      integer,
  duration_min integer not null default 30,
  prep_bn      text,
  unique (clinic_id, code)
);

-- Weekly availability; bookable slots are derived from this minus existing appointments.
create table doctor_schedules (
  id           uuid primary key default gen_random_uuid(),
  doctor_id    uuid not null references doctors(id) on delete cascade,
  weekday      smallint not null check (weekday between 0 and 6),
  start_time   time not null,
  end_time     time not null,
  slot_minutes integer not null default 30,
  check (end_time > start_time)
);

create table faqs (
  id          uuid primary key default gen_random_uuid(),
  clinic_id   uuid not null references clinics(id) on delete cascade,
  topic       text not null,
  question_bn text not null,
  answer_bn   text not null
);

-- ---------- Call data ----------

create table patients (
  id           uuid primary key default gen_random_uuid(),
  clinic_id    uuid not null references clinics(id) on delete cascade,
  full_name    text not null,           -- as spoken (usually Bangla script)
  full_name_en text,                    -- romanised, for search
  phone_e164   text not null check (phone_e164 ~ '^\+8801[3-9][0-9]{8}$'),
  created_at   timestamptz not null default now(),
  unique (clinic_id, phone_e164)        -- a phone number identifies a returning patient
);

create table calls (
  id             uuid primary key default gen_random_uuid(),
  clinic_id      uuid not null references clinics(id) on delete cascade,
  patient_id     uuid references patients(id) on delete set null,
  started_at     timestamptz not null default now(),
  ended_at       timestamptz,
  duration_s     integer,
  status         call_status not null default 'in_progress',
  intent         call_intent,
  summary_bn     text,
  summary_en     text,
  recording_path text,                  -- object path in the private "recordings" bucket
  voice_model    text,
  end_reason     text,                  -- caller_hangup | agent_ended | error | timeout
  error          text,
  created_at     timestamptz not null default now()
);
create index calls_started_at_idx on calls (clinic_id, started_at desc);
create index calls_status_idx on calls (clinic_id, status);

create table transcript_turns (
  id         bigint generated always as identity primary key,
  call_id    uuid not null references calls(id) on delete cascade,
  source     transcript_source not null, -- live = streamed during the call, post_call = re-transcribed recording
  seq        integer not null,
  speaker    speaker not null,
  text_bn    text not null,
  text_en    text,
  started_ms integer,                    -- offset from call start
  unique (call_id, source, seq)
);

-- One row per call: what the caller wanted, as structured + validated fields.
create table call_extractions (
  call_id            uuid primary key references calls(id) on delete cascade,
  patient_name       text,
  patient_name_en    text,
  phone_raw          text,               -- as heard, may contain Bangla digits
  phone_e164         text,               -- null when validation failed
  reason_for_visit   text,
  preferred_date     date,
  preferred_time     time,
  preferred_datetime timestamptz,
  doctor_id          uuid references doctors(id) on delete set null,
  service_id         uuid references services(id) on delete set null,
  outcome            text,
  notes              text,
  -- { "phone": {"ok": false, "reason": "too_short"}, "name": {"ok": true}, ... }
  validation         jsonb not null default '{}'::jsonb,
  model              text,
  created_at         timestamptz not null default now()
);

create table appointments (
  id           uuid primary key default gen_random_uuid(),
  clinic_id    uuid not null references clinics(id) on delete cascade,
  patient_id   uuid not null references patients(id) on delete cascade,
  doctor_id    uuid not null references doctors(id),
  service_id   uuid references services(id),
  call_id      uuid references calls(id) on delete set null, -- the call that created it
  starts_at    timestamptz not null,
  duration_min integer not null default 30,
  status       appointment_status not null default 'booked',
  reason       text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
-- The database, not the model, guarantees there are no double bookings.
create unique index appointments_no_double_booking on appointments (doctor_id, starts_at) where status = 'booked';
create index appointments_patient_idx on appointments (patient_id);

create table callbacks (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null references clinics(id) on delete cascade,
  call_id    uuid references calls(id) on delete set null,
  patient_id uuid references patients(id) on delete set null,
  phone_e164 text,
  reason     text not null,
  status     callback_status not null default 'open',
  created_at timestamptz not null default now()
);

-- Audit trail of what the agent did during a call (tool calls, results, errors).
create table call_events (
  id      bigint generated always as identity primary key,
  call_id uuid not null references calls(id) on delete cascade,
  type    text not null,
  payload jsonb not null default '{}'::jsonb,
  at      timestamptz not null default now()
);
create index call_events_call_idx on call_events (call_id, at);

-- ---------- Access ----------
-- Portal staff (authenticated) can read everything; all writes go through the server with the
-- service-role key, which bypasses RLS. Anonymous visitors get nothing.

do $$
declare t text;
begin
  foreach t in array array['clinics','doctors','services','doctor_schedules','faqs','patients','calls',
                           'transcript_turns','call_extractions','appointments','callbacks','call_events']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy staff_read on %I for select to authenticated using (true)', t);
  end loop;
end $$;

create policy staff_resolve_callbacks on callbacks for update to authenticated using (true) with check (true);

alter publication supabase_realtime add table calls;

insert into storage.buckets (id, name, public) values ('recordings', 'recordings', false) on conflict do nothing;

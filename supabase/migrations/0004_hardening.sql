-- Hardening after the security review, plus re-transcription support.

-- ---------- Transcript quality ----------
-- text_bn is what staff read. When the caller's line was re-transcribed from the recording, the
-- original live speech-to-text is kept here for audit.
alter table transcript_turns add column text_raw text;
alter table calls add column audio_verified boolean not null default false;

-- ---------- Abuse limits ----------
-- A salted hash of the caller's IP address, used only to rate-limit call starts. Not the address.
alter table calls add column client_hash text;
create index calls_client_hash_idx on calls (client_hash, started_at desc);

-- ---------- Shared phones ----------
-- Families share one mobile number. The patient row stays keyed by phone; the name given for a
-- particular booking is stored on the booking, so one caller cannot rename another's record.
alter table appointments add column patient_name text;

-- ---------- Staff allowlist ----------
-- Being signed in is not enough to read patient data: the account must be listed as staff.
-- (Before this, any account that could be created in the project could read everything.)
create table staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  clinic_id  uuid not null references clinics(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table staff enable row level security;
create policy staff_read_own on staff for select to authenticated using (user_id = auth.uid());

create function is_staff() returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from staff where user_id = auth.uid()) $$;
revoke execute on function is_staff() from public, anon;
grant execute on function is_staff() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['clinics','doctors','services','doctor_schedules','faqs','patients','calls',
                           'transcript_turns','call_extractions','appointments','callbacks','call_events']
  loop
    execute format('drop policy staff_read on %I', t);
    execute format('create policy staff_read on %I for select to authenticated using (is_staff())', t);
  end loop;
end $$;

-- Staff may mark a callback done or reopen it, and nothing else about it.
drop policy staff_resolve_callbacks on callbacks;
create policy staff_resolve_callbacks on callbacks for update to authenticated using (is_staff()) with check (is_staff());
revoke update on callbacks from authenticated;
grant update (status) on callbacks to authenticated;

drop policy staff_read_recordings on storage.objects;
create policy staff_read_recordings on storage.objects
  for select to authenticated
  using (bucket_id = 'recordings' and public.is_staff());

-- ---------- Recording bucket ----------
-- 15 MB is well over a 10-minute call at 32 kbit/s; only WebM audio is accepted.
update storage.buckets
   set file_size_limit = 15728640, allowed_mime_types = array['audio/webm']
 where id = 'recordings';

-- ---------- Migration bookkeeping ----------
-- This table was created by the migration script without row-level security, which let anyone
-- with the public key read and edit it.
alter table schema_migrations enable row level security;
revoke all on schema_migrations from anon, authenticated;

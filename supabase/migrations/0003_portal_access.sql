-- Portal staff can play call recordings (through short-lived signed URLs) but the bucket stays private.
create policy staff_read_recordings on storage.objects
  for select to authenticated
  using (bucket_id = 'recordings');

-- Live updates in the portal for the lists staff act on.
alter publication supabase_realtime add table appointments;
alter publication supabase_realtime add table callbacks;

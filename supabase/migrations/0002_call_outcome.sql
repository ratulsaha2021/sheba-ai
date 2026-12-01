-- What the call actually did, separate from the status staff filter on.
-- status  : booked | enquiry | follow_up_needed | incomplete | failed
-- outcome : booked | rescheduled | cancelled | callback_needed | info_given | none
alter table calls add column outcome text;
create index calls_patient_idx on calls (patient_id);

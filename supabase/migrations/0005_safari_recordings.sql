-- Safari records MP4/AAC rather than WebM/Opus.
update storage.buckets
   set allowed_mime_types = array['audio/webm', 'audio/mp4']
 where id = 'recordings';

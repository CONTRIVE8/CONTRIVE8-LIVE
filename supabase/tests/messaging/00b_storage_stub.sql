-- mirrors Supabase's storage.objects closely enough for RLS testing
CREATE SCHEMA IF NOT EXISTS storage;
CREATE TABLE storage.buckets (
  id text PRIMARY KEY, name text, public boolean DEFAULT false,
  file_size_limit bigint, allowed_mime_types text[]
);
-- as created by the base migration: a PRIVATE attachments bucket
INSERT INTO storage.buckets (id, name, public) VALUES ('attachments', 'attachments', false);
CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text, name text, owner uuid, created_at timestamptz DEFAULT now()
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO authenticated;
GRANT ALL ON storage.objects TO authenticated;
-- the ORIGINAL (weak) policies, copied verbatim from the base migration
CREATE POLICY "Conversation participants can view attachments" ON storage.objects
  FOR SELECT USING (bucket_id = 'attachments' AND auth.uid() IS NOT NULL);
CREATE POLICY "Authenticated users can upload attachments" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'attachments' AND auth.uid() IS NOT NULL);
-- a realtime publication, so 3H's publication step has something to act on
CREATE PUBLICATION supabase_realtime;
-- Supabase's helper: the folder parts of an object path (everything except the file name)
CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS
$$ SELECT (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
GRANT EXECUTE ON FUNCTION storage.foldername(text) TO authenticated, anon;

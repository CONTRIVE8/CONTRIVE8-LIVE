-- Batch 3G: message attachments (images, video, documents) on PRIVATE storage.
-- Reuses the existing private `attachments` bucket and the messages table.

-- ---------------------------------------------------------------------
-- 1. Attachment metadata
-- ---------------------------------------------------------------------
-- attachment_url now stores the object's storage PATH (not a public URL);
-- the app hands out short-lived signed URLs at view time. These columns let
-- the UI show a file card (name/size) without downloading anything.
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS attachment_name text,
  ADD COLUMN IF NOT EXISTS attachment_size bigint,
  ADD COLUMN IF NOT EXISTS attachment_mime text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_attachment_meta_check') THEN
    ALTER TABLE public.messages ADD CONSTRAINT messages_attachment_meta_check CHECK (
      (attachment_name IS NULL OR char_length(attachment_name) <= 255)
      AND (attachment_size IS NULL OR attachment_size >= 0)
      AND (attachment_mime IS NULL OR char_length(attachment_mime) <= 255)
    );
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2. Storage access: membership-scoped, own-folder writes
-- ---------------------------------------------------------------------
-- The previous policies on the `attachments` bucket were:
--   SELECT: auth.uid() IS NOT NULL          (ANY logged-in user could read ANY file)
--   INSERT: auth.uid() IS NOT NULL          (anyone could write anywhere)
-- despite a comment saying "participant access". Replaced below.
--
-- Object path convention:  <conversation_id>/<uploader_user_id>/<file>
--   * segment 1 -> only participants of that conversation may read/write it
--   * segment 2 -> you may only write into / delete from YOUR OWN folder, so
--                  nobody can overwrite or remove another participant's file

CREATE OR REPLACE FUNCTION public.attachment_path_conversation(_name text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
AS $$
  -- Returns NULL (not an error) for anything that isn't a well-formed uuid, so
  -- a hostile path can never make a policy throw instead of simply denying.
  SELECT CASE
    WHEN split_part(_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN split_part(_name, '/', 1)::uuid
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION public.attachment_path_is_well_formed(_name text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  -- exactly three non-empty segments: conversation / user / file
  SELECT array_length(string_to_array(_name, '/'), 1) = 3
     AND split_part(_name, '/', 1) <> ''
     AND split_part(_name, '/', 2) <> ''
     AND split_part(_name, '/', 3) <> ''
$$;

DROP POLICY IF EXISTS "Conversation participants can view attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload attachments" ON storage.objects;
DROP POLICY IF EXISTS "Participants can read conversation attachments" ON storage.objects;
DROP POLICY IF EXISTS "Participants can upload to their own attachment folder" ON storage.objects;
DROP POLICY IF EXISTS "Uploaders can delete their own attachments" ON storage.objects;

CREATE POLICY "Participants can read conversation attachments" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'attachments'
    AND public.is_conversation_participant(public.attachment_path_conversation(name), auth.uid())
  );

CREATE POLICY "Participants can upload to their own attachment folder" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'attachments'
    AND public.attachment_path_is_well_formed(name)
    AND split_part(name, '/', 2) = auth.uid()::text
    AND public.is_conversation_participant(public.attachment_path_conversation(name), auth.uid())
  );

-- Needed to clean up an upload whose message failed to send, and to remove
-- the file when its message is unsent. Own folder only.
CREATE POLICY "Uploaders can delete their own attachments" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'attachments'
    AND public.attachment_path_is_well_formed(name)
    AND split_part(name, '/', 2) = auth.uid()::text
    AND public.is_conversation_participant(public.attachment_path_conversation(name), auth.uid())
  );
-- (No UPDATE policy on purpose: uploads are write-once, x-upsert is false.)

-- ---------------------------------------------------------------------
-- 2b. Enforce file type and size ON THE BUCKET (not just in the browser)
-- ---------------------------------------------------------------------
-- The client already validates files, but a browser check is advisory: anyone
-- can call the storage API directly. The bucket itself now refuses anything
-- over 50 MB (the largest allowed kind, video) or outside this list. (Finer
-- per-kind limits - 10 MB images, 20 MB documents - stay client-side because a
-- bucket has a single limit.) SVG, HTML and executables are deliberately absent.
-- Keep this list identical to ALLOWED_MIME_TYPES in src/lib/messageAttachments.ts;
-- a unit test fails if they drift apart.
UPDATE storage.buckets
SET file_size_limit = 52428800,
    allowed_mime_types = ARRAY[
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv'
    ]
WHERE id = 'attachments';

-- ---------------------------------------------------------------------
-- 3. Message update guard: cover the new columns
-- ---------------------------------------------------------------------
-- Same rules as before (non-senders may only flip is_read; the sender may
-- only unsend inside the window; unsent messages can't be restored; no
-- editing) - now also protecting attachment metadata, and wiping it on unsend
-- so a deleted message leaks neither its text nor its file name.
CREATE OR REPLACE FUNCTION public.guard_message_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.sender_id <> OLD.sender_id
     OR NEW.conversation_id <> OLD.conversation_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Message ownership and placement cannot be changed'
      USING ERRCODE = '42501';
  END IF;

  IF auth.uid() <> OLD.sender_id THEN
    IF NEW.content IS DISTINCT FROM OLD.content
       OR NEW.is_deleted IS DISTINCT FROM OLD.is_deleted
       OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
       OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
       OR NEW.attachment_name IS DISTINCT FROM OLD.attachment_name
       OR NEW.attachment_size IS DISTINCT FROM OLD.attachment_size
       OR NEW.attachment_mime IS DISTINCT FROM OLD.attachment_mime
       OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
       OR NEW.forwarded_from_sender_id IS DISTINCT FROM OLD.forwarded_from_sender_id THEN
      RAISE EXCEPTION 'Only the sender can modify a message'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- The sender is updating their own message.
  IF OLD.is_deleted AND NOT NEW.is_deleted THEN
    RAISE EXCEPTION 'A deleted message cannot be restored'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.is_deleted AND NOT OLD.is_deleted THEN
    IF now() - OLD.created_at > public.message_unsend_window() THEN
      RAISE EXCEPTION 'The unsend window for this message has expired'
        USING ERRCODE = '42501';
    END IF;
    NEW.content := '';
    NEW.attachment_url := NULL;
    NEW.attachment_type := NULL;
    NEW.attachment_name := NULL;
    NEW.attachment_size := NULL;
    NEW.attachment_mime := NULL;
  ELSIF NEW.is_deleted THEN
    NEW.content := '';
    NEW.attachment_url := NULL;
    NEW.attachment_type := NULL;
    NEW.attachment_name := NULL;
    NEW.attachment_size := NULL;
    NEW.attachment_mime := NULL;
  ELSIF NEW.content IS DISTINCT FROM OLD.content
     OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url
     OR NEW.attachment_type IS DISTINCT FROM OLD.attachment_type
     OR NEW.attachment_name IS DISTINCT FROM OLD.attachment_name
     OR NEW.attachment_size IS DISTINCT FROM OLD.attachment_size
     OR NEW.attachment_mime IS DISTINCT FROM OLD.attachment_mime THEN
    RAISE EXCEPTION 'Editing messages is not supported'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------
-- 4. A message's attachment must be a file in THIS conversation, uploaded by
--    THE SENDER
-- ---------------------------------------------------------------------
-- Without this, a client could store any string in attachment_url (an
-- external tracking URL, a path from some other conversation, ...). With it,
-- attachment_url is always <this conversation>/<the sender>/<file>, which is
-- exactly what the storage policies authorise.
CREATE OR REPLACE FUNCTION public.validate_message_attachment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.attachment_url IS NULL THEN
    -- no attachment: its metadata must be empty too
    IF NEW.attachment_type IS NOT NULL OR NEW.attachment_name IS NOT NULL
       OR NEW.attachment_size IS NOT NULL OR NEW.attachment_mime IS NOT NULL THEN
      RAISE EXCEPTION 'Attachment metadata without an attachment'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.attachment_type IS NULL THEN
    RAISE EXCEPTION 'An attachment needs a type'
      USING ERRCODE = '23514';
  END IF;

  IF NOT public.attachment_path_is_well_formed(NEW.attachment_url)
     OR split_part(NEW.attachment_url, '/', 1) <> NEW.conversation_id::text
     OR split_part(NEW.attachment_url, '/', 2) <> NEW.sender_id::text THEN
    RAISE EXCEPTION 'Attachment must be a file uploaded by the sender to this conversation'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_message_attachment ON public.messages;
CREATE TRIGGER trg_validate_message_attachment
  BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.validate_message_attachment();

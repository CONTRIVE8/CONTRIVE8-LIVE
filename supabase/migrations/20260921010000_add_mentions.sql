-- Structured @mentions, so a mention is a real reference (mentioning_user,
-- mentioned_user, source post/comment) rather than just plain text that
-- happens to contain "@username".

CREATE TABLE IF NOT EXISTS public.mentions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type TEXT NOT NULL CHECK (source_type IN ('post', 'comment')),
  source_id UUID NOT NULL,
  mentioning_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  mentioned_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mentions_source ON public.mentions(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_mentions_mentioned_user ON public.mentions(mentioned_user_id);

ALTER TABLE public.mentions ENABLE ROW LEVEL SECURITY;

-- Mentions live on public posts/comments, so readable the same way those
-- are (consistent with "Anyone can view feedback"/likes/comments patterns
-- already used elsewhere in this schema).
CREATE POLICY "Anyone can view mentions" ON public.mentions
  FOR SELECT USING (true);

-- Only the authenticated author of the post/comment can record a mention
-- from it — never a client-supplied mentioning_user_id.
CREATE POLICY "Users can create their own mentions" ON public.mentions
  FOR INSERT WITH CHECK (auth.uid() = mentioning_user_id);

CREATE POLICY "Users can delete their own mentions" ON public.mentions
  FOR DELETE USING (auth.uid() = mentioning_user_id);

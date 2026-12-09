-- CONTRIVE8 Phase 1, P5 and P7: two approved targeted indexes.
CREATE INDEX IF NOT EXISTS comments_parent_id_idx
  ON public.comments (parent_id);

CREATE INDEX IF NOT EXISTS hackathon_registrations_user_id_idx
  ON public.hackathon_registrations (user_id);

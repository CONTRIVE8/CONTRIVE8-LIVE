-- OPTIONAL, run by hand. Removes the three demo "tracks" that shipped with the first version of Learning
-- (Startup Foundations, Growth & Strategy, Fundraising Mastery) and the progress people recorded on them.
-- The new Learning platform does not use them; the migration only retires them (nobody can write to them any more).
-- Look first:
--   select id, title from public.learning_tracks;
--   select count(*) from public.user_progress;
-- Then run:
delete from public.learning_tracks where title in ('Startup Foundations', 'Growth & Strategy', 'Fundraising Mastery');
-- (user_progress rows for those tracks go with them because of ON DELETE CASCADE.)

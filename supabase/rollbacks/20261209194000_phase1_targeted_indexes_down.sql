-- Rollback for 20261209194000_phase1_targeted_indexes.sql - drops only the two new indexes.
DROP INDEX IF EXISTS public.comments_parent_id_idx;
DROP INDEX IF EXISTS public.hackathon_registrations_user_id_idx;

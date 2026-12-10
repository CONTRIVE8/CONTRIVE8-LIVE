-- Rollback for P9A talents_page RPC.
DROP FUNCTION IF EXISTS public.talents_page(text, text[], text, integer, integer, integer);

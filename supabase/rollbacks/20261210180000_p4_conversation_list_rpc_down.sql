-- Rollback for P4 conversation-list RPC.
DROP FUNCTION IF EXISTS public.conversation_list(integer, integer);

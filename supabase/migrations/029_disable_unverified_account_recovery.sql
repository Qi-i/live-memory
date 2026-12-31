-- Disable unverified self-service account recovery; preserve signatures for legacy callers.
-- This migration never reads or modifies account records, sessions, passwords or profiles.
BEGIN;
CREATE OR REPLACE FUNCTION live_memory_private.recover_account_password(
 input_username text,input_recovery_email text,input_new_password text
) RETURNS boolean
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path = ''
 AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public.echo_recover_account_password(
 input_username text,input_recovery_email text,input_new_password text
) RETURNS boolean
 LANGUAGE sql
 SECURITY INVOKER
 SET search_path = ''
 AS $$ SELECT false $$;
REVOKE ALL ON FUNCTION live_memory_private.recover_account_password(text,text,text)
 FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.echo_recover_account_password(text,text,text)
 FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION public.echo_recover_account_password(text,text,text)
 IS 'Disabled: account recovery requires independently verified control; legacy signature retained without password writes.';
COMMENT ON FUNCTION live_memory_private.recover_account_password(text,text,text)
 IS 'Disabled: never reads account profiles or updates credentials.';
COMMIT;

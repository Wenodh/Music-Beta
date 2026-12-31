-- Rollback for 20261213000001_harden_turn_credentials.sql
REVOKE EXECUTE ON FUNCTION public.consume_turn_credential_quota(TEXT, INTEGER, INTEGER) FROM service_role;
DROP FUNCTION IF EXISTS public.consume_turn_credential_quota(TEXT, INTEGER, INTEGER);
DROP TABLE IF EXISTS public.turn_credential_rate_limits;

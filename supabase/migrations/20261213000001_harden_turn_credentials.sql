-- Rate-limit authenticated and anonymous requests for TURN credentials.
-- The Edge Function invokes this RPC with the service-role key only. Anonymous
-- callers are keyed by a one-way hash of the gateway-provided client IP.
CREATE TABLE IF NOT EXISTS public.turn_credential_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    window_started_at TIMESTAMPTZ NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count >= 0)
);

ALTER TABLE public.turn_credential_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.turn_credential_rate_limits FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.consume_turn_credential_quota(
    p_bucket_key TEXT,
    p_window_seconds INTEGER DEFAULT 600,
    p_max_requests INTEGER DEFAULT 20
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    current_count INTEGER;
BEGIN
    IF p_bucket_key IS NULL OR length(p_bucket_key) < 8 OR length(p_bucket_key) > 128
       OR p_window_seconds < 1 OR p_max_requests < 1 THEN
        RETURN FALSE;
    END IF;

    INSERT INTO public.turn_credential_rate_limits AS limits (
        bucket_key, window_started_at, request_count
    )
    VALUES (p_bucket_key, NOW(), 1)
    ON CONFLICT (bucket_key) DO UPDATE
    SET
        window_started_at = CASE
            WHEN limits.window_started_at <= NOW() - make_interval(secs => p_window_seconds)
                THEN NOW()
            ELSE limits.window_started_at
        END,
        request_count = CASE
            WHEN limits.window_started_at <= NOW() - make_interval(secs => p_window_seconds)
                THEN 1
            ELSE limits.request_count + 1
        END
    RETURNING request_count INTO current_count;

    RETURN current_count <= p_max_requests;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_turn_credential_quota(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_turn_credential_quota(TEXT, INTEGER, INTEGER) TO service_role;

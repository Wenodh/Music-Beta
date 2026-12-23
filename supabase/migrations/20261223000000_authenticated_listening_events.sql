-- Authenticated recommendation events are private to their owner.
-- Guest sessions remain device-local and are never inserted into this table.
CREATE TABLE IF NOT EXISTS public.listening_events (
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    event_id UUID NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('listening_session', 'favorite_added')),
    song_id TEXT NOT NULL,
    song_name TEXT NOT NULL,
    artist_name TEXT NOT NULL,
    album_name TEXT,
    image_url TEXT,
    duration_played_seconds NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (duration_played_seconds >= 0),
    completion_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (completion_percentage BETWEEN 0 AND 100),
    playback_speed NUMERIC(5, 2) NOT NULL DEFAULT 1 CHECK (playback_speed > 0),
    event_timestamp TIMESTAMPTZ NOT NULL,
    source TEXT NOT NULL DEFAULT 'unknown' CHECK (source IN ('home', 'daily_mix', 'search', 'queue', 'library', 'radio', 'unknown')),
    intent TEXT NOT NULL DEFAULT 'unknown' CHECK (intent IN ('intentional', 'autoplay', 'unknown')),
    end_reason TEXT CHECK (end_reason IS NULL OR end_reason IN ('paused', 'track_changed', 'completed', 'interrupted', 'skipped', 'unknown')),
    is_replay BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, event_id)
);

CREATE INDEX IF NOT EXISTS listening_events_user_timestamp_idx
    ON public.listening_events (user_id, event_timestamp DESC);
CREATE INDEX IF NOT EXISTS listening_events_user_song_idx
    ON public.listening_events (user_id, song_id);

ALTER TABLE public.listening_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.listening_events FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.listening_events TO authenticated;

DROP POLICY IF EXISTS "Users can read their own listening events" ON public.listening_events;
CREATE POLICY "Users can read their own listening events"
    ON public.listening_events FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own listening events" ON public.listening_events;
CREATE POLICY "Users can insert their own listening events"
    ON public.listening_events FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own listening events" ON public.listening_events;
CREATE POLICY "Users can update their own listening events"
    ON public.listening_events FOR UPDATE TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

COMMENT ON TABLE public.listening_events IS
    'Private, idempotent listening signals for signed-in recommendations. Guest events stay local.';

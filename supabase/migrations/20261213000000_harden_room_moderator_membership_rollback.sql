-- Rollback for 20261213000000_harden_room_moderator_membership.sql
-- Restores the previous room-authority function bodies. This deliberately
-- reverts the active-membership check and should only be used for emergency
-- rollback; reapply the hardening migration immediately after the incident.

CREATE OR REPLACE FUNCTION public.moderate_room_participant(
    target_room_code VARCHAR,
    target_user_id UUID,
    moderation_action TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    caller_id UUID := auth.uid();
    room_row public.listening_rooms%ROWTYPE;
    affected_rows INTEGER;
BEGIN
    IF caller_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    IF moderation_action NOT IN ('kick', 'mute', 'unmute') THEN
        RETURN jsonb_build_object('success', false, 'message', 'Invalid moderation action');
    END IF;

    IF target_user_id IS NULL OR target_user_id = caller_id THEN
        RAISE EXCEPTION 'Invalid moderation target';
    END IF;

    SELECT * INTO room_row
    FROM public.listening_rooms
    WHERE room_code = target_room_code OR id::text = target_room_code
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Listening room not found';
    END IF;

    IF room_row.host_id <> caller_id
       AND NOT (caller_id = ANY(room_row.co_host_ids)) THEN
        RAISE EXCEPTION 'Only the host or an authorized co-host can moderate this room';
    END IF;

    IF target_user_id = room_row.host_id THEN
        RAISE EXCEPTION 'The room host cannot be moderated';
    END IF;

    IF moderation_action = 'kick' THEN
        UPDATE public.room_participants
        SET status = 'kicked', last_ping = NOW()
        WHERE room_id = room_row.id
          AND user_id = target_user_id
          AND status <> 'kicked';
    ELSIF moderation_action = 'mute' THEN
        UPDATE public.room_participants
        SET status = 'muted', last_ping = NOW()
        WHERE room_id = room_row.id
          AND user_id = target_user_id
          AND status IN ('joined', 'reconnecting');
    ELSE
        UPDATE public.room_participants
        SET status = 'joined', last_ping = NOW()
        WHERE room_id = room_row.id
          AND user_id = target_user_id
          AND status = 'muted';
    END IF;

    GET DIAGNOSTICS affected_rows = ROW_COUNT;

    IF affected_rows = 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'message', 'Participant is not eligible for this moderation action'
        );
    END IF;

    IF moderation_action = 'kick' THEN
        UPDATE public.listening_rooms
        SET co_host_ids = array_remove(co_host_ids, target_user_id),
            updated_at = NOW()
        WHERE id = room_row.id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'room_code', room_row.room_code,
        'target_user_id', target_user_id,
        'action', moderation_action
    );
END;
$$;

REVOKE ALL ON FUNCTION public.moderate_room_participant(VARCHAR, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.moderate_room_participant(VARCHAR, UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.moderate_room_participant(VARCHAR, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_room_chat_muted(
    target_room_code TEXT,
    is_muted BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    caller_id UUID := auth.uid();
    room_row public.listening_rooms%ROWTYPE;
BEGIN
    IF caller_id IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    SELECT * INTO room_row
    FROM public.listening_rooms
    WHERE room_code = target_room_code
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Listening room not found';
    END IF;

    IF room_row.host_id <> caller_id
       AND NOT (caller_id = ANY(room_row.co_host_ids)) THEN
        RAISE EXCEPTION 'Only the host or an authorized co-host can mute room chat';
    END IF;

    UPDATE public.listening_rooms
    SET settings = jsonb_set(
            COALESCE(settings, '{}'::jsonb),
            '{mute_chat}',
            to_jsonb(COALESCE(is_muted, false)),
            true
        ),
        updated_at = NOW()
    WHERE id = room_row.id;

    RETURN jsonb_build_object('success', true, 'is_muted', COALESCE(is_muted, false));
END;
$$;

REVOKE ALL ON FUNCTION public.set_room_chat_muted(TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_room_chat_muted(TEXT, BOOLEAN) FROM anon;
GRANT EXECUTE ON FUNCTION public.set_room_chat_muted(TEXT, BOOLEAN) TO authenticated;


-- Restore the previous participant and host update policies.
DROP POLICY IF EXISTS "Host can update room" ON public.listening_rooms;
CREATE POLICY "Host can update room" ON public.listening_rooms
    FOR UPDATE
    USING (auth.uid() = host_id)
    WITH CHECK (auth.uid() = host_id);

DROP POLICY IF EXISTS "Users or host can update participant state" ON public.room_participants;
CREATE POLICY "Users or host can update participant state" ON public.room_participants
    FOR UPDATE
    USING (
        (auth.uid() = user_id AND status <> 'kicked')
        OR EXISTS (
            SELECT 1 FROM public.listening_rooms r
            WHERE r.id = room_participants.room_id
              AND r.host_id = auth.uid()
        )
    )
    WITH CHECK (
        (
            auth.uid() = user_id
            AND status IN ('left', 'reconnecting', 'muted')
            AND role = CASE
                WHEN EXISTS (
                    SELECT 1 FROM public.listening_rooms r
                    WHERE r.id = room_id AND r.host_id = auth.uid()
                ) THEN 'host'
                WHEN EXISTS (
                    SELECT 1 FROM public.listening_rooms r
                    WHERE r.id = room_id AND auth.uid() = ANY(r.co_host_ids)
                ) THEN 'co-host'
                ELSE 'listener'
            END
        )
        OR EXISTS (
            SELECT 1 FROM public.listening_rooms r
            WHERE r.id = room_participants.room_id
              AND r.host_id = auth.uid()
              AND (room_participants.role <> 'host' OR room_participants.user_id = r.host_id)
              AND (room_participants.role <> 'co-host' OR room_participants.user_id = ANY(r.co_host_ids))
        )
    );


-- Restore the previous host room-deletion policy.
DROP POLICY IF EXISTS "Host can delete or close room" ON public.listening_rooms;
CREATE POLICY "Host can delete or close room" ON public.listening_rooms
    FOR DELETE USING (auth.uid() = host_id);

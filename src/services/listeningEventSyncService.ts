import { supabase } from '../lib/supabase';
import { belongsToListeningAccount, getStoredListeningSessions, getStoredFavoriteInteractions, markListeningEventsSynced, type StoredListeningSession } from './listeningEventStore';

const BATCH_SIZE = 100;
let activeUserId: string | null = null;
let syncInFlight: Promise<void> | null = null;
let syncRequestedAgain = false;

const toCloudRow = (event: StoredListeningSession, userId: string) => ({
    user_id: userId,
    event_id: event.id,
    event_type: event.eventType,
    song_id: event.songId,
    song_name: event.songName,
    artist_name: event.artistName,
    album_name: event.albumName ?? null,
    image_url: event.imageUrl ?? null,
    duration_played_seconds: event.durationPlayedSeconds,
    completion_percentage: event.completionPercentage,
    playback_speed: event.playbackSpeed,
    event_timestamp: new Date(event.timestamp).toISOString(),
    source: event.source,
    intent: event.intent,
    end_reason: event.endReason ?? null,
    is_replay: event.isReplay ?? false,
});

const performSync = async (userId: string): Promise<void> => {
    // Re-check the active session before every batch. A sign-out/account switch
    // must stop the previous account's queued work immediately.
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || user.id !== userId || activeUserId !== userId) return;

    const [sessions, favorites] = await Promise.all([
        getStoredListeningSessions(),
        getStoredFavoriteInteractions(),
    ]);
    const pending = [...sessions, ...favorites].filter(
        (event) => belongsToListeningAccount(event, userId) && !event.cloudSyncedAt
    );

    for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
        const { data: { user: currentUser }, error: currentAuthError } = await supabase.auth.getUser();
        if (currentAuthError || !currentUser || currentUser.id !== userId || activeUserId !== userId) return;

        const batch = pending.slice(offset, offset + BATCH_SIZE);
        const { error } = await supabase.from('listening_events').upsert(
            batch.map((event) => toCloudRow(event, userId)),
            { onConflict: 'user_id,event_id' }
        );
        if (error) {
            console.warn('[ListeningEventSync] Cloud sync deferred:', error.message);
            return;
        }
        await markListeningEventsSynced(batch.map((event) => event.id), userId, Date.now());
    }
};

export const requestListeningEventSync = (userId = activeUserId): void => {
    if (!userId || userId !== activeUserId) return;
    if (syncInFlight) {
        syncRequestedAgain = true;
        return;
    }
    syncInFlight = performSync(userId)
        .catch((error) => console.warn('[ListeningEventSync] Sync unavailable:', error))
        .finally(() => {
            syncInFlight = null;
            if (syncRequestedAgain) {
                syncRequestedAgain = false;
                requestListeningEventSync();
            }
        });
};

export const initializeListeningEventSync = (): (() => void) => {
    const applyUser = (userId: string | null) => {
        activeUserId = userId;
        if (userId) requestListeningEventSync(userId);
    };

    void supabase.auth.getSession().then(({ data: { session } }) => applyUser(session?.user.id ?? null));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        applyUser(session?.user.id ?? null);
    });

    const handlePendingEvent = () => requestListeningEventSync();
    const handleOnline = () => requestListeningEventSync();
    window.addEventListener('vibeon:listening-event-persisted', handlePendingEvent);
    window.addEventListener('online', handleOnline);

    return () => {
        activeUserId = null;
        subscription.unsubscribe();
        window.removeEventListener('vibeon:listening-event-persisted', handlePendingEvent);
        window.removeEventListener('online', handleOnline);
    };
};

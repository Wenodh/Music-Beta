import {
    getStoredFavoriteInteractions,
    getStoredListeningSessions,
    type StoredListeningSession,
} from './listeningEventStore';

export interface TasteProfile {
    artistScores: Record<string, number>;
    confidence: number;
    evidenceCount: number;
    distinctTrackCount: number;
}

type CloudListeningEvent = {
    event_id: string;
    event_type: StoredListeningSession['eventType'];
    song_id: string;
    song_name: string;
    artist_name: string;
    album_name: string | null;
    image_url: string | null;
    duration_played_seconds: number;
    completion_percentage: number;
    playback_speed: number;
    event_timestamp: string;
    source: StoredListeningSession['source'];
    intent: StoredListeningSession['intent'];
    end_reason: StoredListeningSession['endReason'] | null;
    is_replay: boolean;
};

const PROFILE_LOOKBACK_DAYS = 180;
const CLOUD_PAGE_SIZE = 500;
const MAX_CLOUD_EVENTS = 2000;
const PROFILE_CACHE_MS = 60_000;

let cachedProfile: { userId: string | null; expiresAt: number; profile: TasteProfile } | null = null;

const normalizeArtist = (value: unknown): string =>
    typeof value === 'string' ? value.trim().toLocaleLowerCase() : '';

const getArtist = (song: any): string =>
    normalizeArtist(song?.primaryArtists || song?.artist || song?.subtitle);

/** Guest profiles use only unowned device-local events; signed-in profiles use only that account's events. */
export const filterEventsForProfileScope = (
    events: StoredListeningSession[],
    userId: string | null
): StoredListeningSession[] => events.filter((event) =>
    userId ? event.ownerUserId === userId : !event.ownerUserId
);

/** Merge by immutable event ID; cloud rows replace their local copies without double-counting. */
export const mergeTasteEvents = (
    localEvents: StoredListeningSession[],
    cloudEvents: StoredListeningSession[]
): StoredListeningSession[] => {
    const byId = new Map(localEvents.map((event) => [event.id, event]));
    cloudEvents.forEach((event) => byId.set(event.id, event));
    return [...byId.values()];
};

const fromCloudEvent = (row: CloudListeningEvent, userId: string): StoredListeningSession => ({
    id: row.event_id,
    songId: row.song_id,
    songName: row.song_name,
    artistName: row.artist_name,
    albumName: row.album_name ?? undefined,
    imageUrl: row.image_url ?? undefined,
    durationPlayedSeconds: Number(row.duration_played_seconds) || 0,
    completionPercentage: Number(row.completion_percentage) || 0,
    playbackSpeed: Number(row.playback_speed) || 1,
    timestamp: Date.parse(row.event_timestamp) || 0,
    eventType: row.event_type,
    source: row.source,
    intent: row.intent,
    endReason: row.end_reason ?? undefined,
    isReplay: row.is_replay,
    ownerUserId: userId,
    cloudSyncedAt: 0,
});

const fetchCloudTasteEvents = async (supabaseClient: typeof import('../lib/supabase').supabase, userId: string): Promise<StoredListeningSession[]> => {
    const cutoff = new Date(Date.now() - PROFILE_LOOKBACK_DAYS * 86_400_000).toISOString();
    const events: StoredListeningSession[] = [];

    for (let offset = 0; offset < MAX_CLOUD_EVENTS; offset += CLOUD_PAGE_SIZE) {
        const { data, error } = await supabaseClient
            .from('listening_events')
            .select('event_id,event_type,song_id,song_name,artist_name,album_name,image_url,duration_played_seconds,completion_percentage,playback_speed,event_timestamp,source,intent,end_reason,is_replay')
            .eq('user_id', userId)
            .gte('event_timestamp', cutoff)
            .order('event_timestamp', { ascending: false })
            .range(offset, offset + CLOUD_PAGE_SIZE - 1);

        if (error) throw error;
        const rows = (data ?? []) as CloudListeningEvent[];
        events.push(...rows.map((row) => fromCloudEvent(row, userId)));
        if (rows.length < CLOUD_PAGE_SIZE) break;
    }

    return events;
};

export const buildTasteProfile = (
    events: StoredListeningSession[],
    now = Date.now()
): TasteProfile => {
    const artistTotals = new Map<string, number>();
    const distinctTracks = new Set<string>();
    let evidenceCount = 0;
    let totalEvidenceWeight = 0;

    for (const event of events) {
        const artist = normalizeArtist(event.artistName);
        if (!artist) continue;
        const ageDays = Math.max(0, (now - event.timestamp) / 86_400_000);
        const recency = Math.pow(0.5, ageDays / 45);
        let weight = 0;

        if (event.eventType === 'favorite_added') {
            weight = 3 * recency;
            distinctTracks.add(event.songId);
        } else if (event.eventType === 'listening_session' && event.durationPlayedSeconds > 0) {
            const listenedMinutes = Math.min(event.durationPlayedSeconds, 240) / 60;
            const completion = Math.min(100, Math.max(0, event.completionPercentage)) / 100;
            weight = Math.sqrt(listenedMinutes) * (0.25 + completion * 0.75) * recency;
            if (event.isReplay) weight *= 1.35;
            if (event.intent === 'autoplay') weight *= 0.5;
            else if (event.intent === 'unknown') weight *= 0.75;
            if (event.endReason === 'skipped' && event.durationPlayedSeconds < 20) {
                weight -= 0.5 * recency;
            }
            distinctTracks.add(event.songId);
            evidenceCount += 1;
        }

        if (weight !== 0) {
            artistTotals.set(artist, (artistTotals.get(artist) ?? 0) + weight);
            totalEvidenceWeight += Math.abs(weight);
            if (event.eventType === 'favorite_added') evidenceCount += 1;
        }
    }

    const maxScore = Math.max(0, ...artistTotals.values());
    const artistScores: Record<string, number> = {};
    if (maxScore > 0) {
        artistTotals.forEach((score, artist) => {
            artistScores[artist] = Math.max(0, score) / maxScore;
        });
    }

    const evidenceConfidence = Math.min(1, Math.log1p(totalEvidenceWeight) / Math.log1p(24));
    const coverageConfidence = Math.min(1, distinctTracks.size / 8);
    const confidence = Math.min(1, evidenceConfidence * (0.35 + coverageConfidence * 0.65));

    return {
        artistScores,
        confidence,
        evidenceCount,
        distinctTrackCount: distinctTracks.size,
    };
};

export const rankRecommendationCandidates = <T>(
    candidates: T[],
    profile: TasteProfile | null,
    recentSongIds: Set<string> = new Set()
): T[] => {
    if (!profile || profile.confidence <= 0 || candidates.length < 2) return candidates;

    const scored = candidates
        .map((song, index) => ({
            song,
            index,
            id: String((song as any)?.id ?? ''),
            artist: getArtist(song),
            affinity: profile.artistScores[getArtist(song)] ?? 0,
        }))
        .filter((candidate) => !candidate.id || !recentSongIds.has(candidate.id))
        .sort((a, b) => {
            const aScore = a.affinity * profile.confidence * 0.75 + (1 / (a.index + 1)) * 0.001;
            const bScore = b.affinity * profile.confidence * 0.75 + (1 / (b.index + 1)) * 0.001;
            return bScore - aScore;
        });

    const ranked: typeof scored = [];
    const remaining = [...scored];
    while (remaining.length) {
        const previousArtistCount = new Map<string, number>();
        ranked.slice(-4).forEach((item) => {
            if (item.artist) previousArtistCount.set(item.artist, (previousArtistCount.get(item.artist) ?? 0) + 1);
        });
        const nextIndex = remaining.findIndex((item) =>
            !item.artist || (previousArtistCount.get(item.artist) ?? 0) < 2
        );
        ranked.push(remaining.splice(nextIndex < 0 ? 0 : nextIndex, 1)[0]);
    }

    return ranked.map((item) => item.song);
};

/**
 * Uses private cloud events for signed-in users so taste follows their account
 * across devices. Guests remain strictly device-local. If the migration/table is
 * unavailable, signed-in users fall back to only their locally owned events.
 */
export const getLocalTasteProfile = async (): Promise<TasteProfile> => {
    let supabaseClient: typeof import('../lib/supabase').supabase | null = null;
    let userId: string | null = null;
    try {
        const supabaseModule = await import('../lib/supabase');
        supabaseClient = supabaseModule.supabase;
        const { data: { user }, error: authError } = await supabaseClient.auth.getUser();
        userId = !authError && user ? user.id : null;
    } catch (error) {
        // Keep the pure local profile usable in tests and degraded/offline environments.
        console.warn('[Recommendations] Auth context unavailable; using guest-local signals only:', error);
    }

    if (cachedProfile && cachedProfile.userId === userId && cachedProfile.expiresAt > Date.now()) {
        return cachedProfile.profile;
    }

    const [sessions, favorites] = await Promise.all([
        getStoredListeningSessions(),
        getStoredFavoriteInteractions(),
    ]);
    const scopedLocalEvents = filterEventsForProfileScope([...sessions, ...favorites], userId);

    let profileEvents = scopedLocalEvents;
    if (userId && supabaseClient) {
        try {
            const cloudEvents = await fetchCloudTasteEvents(supabaseClient, userId);
            profileEvents = mergeTasteEvents(scopedLocalEvents, cloudEvents);
        } catch (error) {
            // The migration may not yet be deployed. Local owned events remain usable.
            console.warn('[Recommendations] Cloud taste profile unavailable; using this device:', error);
        }
    }

    const profile = buildTasteProfile(profileEvents);
    cachedProfile = { userId, expiresAt: Date.now() + PROFILE_CACHE_MS, profile };
    return profile;
};

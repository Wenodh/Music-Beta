import type { Song } from '../types/music';
import { supabase } from '../lib/supabase';

export type ListeningEndReason = 'paused' | 'track_changed' | 'completed' | 'interrupted' | 'skipped' | 'unknown';
export type ListeningSource = 'home' | 'daily_mix' | 'search' | 'queue' | 'library' | 'radio' | 'unknown';
export type ListeningIntent = 'intentional' | 'autoplay' | 'unknown';

export interface StoredListeningSession {
    id: string;
    songId: string;
    songName: string;
    artistName: string;
    albumName?: string;
    imageUrl?: string;
    durationPlayedSeconds: number;
    completionPercentage: number;
    playbackSpeed: number;
    timestamp: number;
    eventType: 'listening_session' | 'favorite_added';
    isReplay?: boolean;
    source: ListeningSource;
    intent: ListeningIntent;
    endReason?: ListeningEndReason;
    /** Set only when the event was created during this authenticated account session. */
    ownerUserId?: string;
    cloudSyncedAt?: number;
}

const DB_NAME = 'vibeon_listening_analytics';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';
const FLUSH_INTERVAL_SECONDS = 10;
const MAX_STORED_EVENTS = 5000;

interface ActiveSession {
    event: StoredListeningSession;
    lastPosition: number | null;
    lastPersistedDuration: number;
    effectiveListeningSeconds: number;
}

let databasePromise: Promise<IDBDatabase> | null = null;
let activeSession: ActiveSession | null = null;
const playedSongIdsThisRuntime = new Set<string>();
let pendingAttribution: { source: ListeningSource; intent: ListeningIntent; createdAt: number } = { source: 'unknown', intent: 'unknown', createdAt: 0 };

export const setNextListeningAttribution = (source: ListeningSource, intent: ListeningIntent = 'intentional'): void => {
    pendingAttribution = { source, intent, createdAt: Date.now() };
};

export const consumeListeningAttribution = (): { source: ListeningSource; intent: ListeningIntent } => {
    const attribution = Date.now() - pendingAttribution.createdAt <= 15_000
        ? { source: pendingAttribution.source, intent: pendingAttribution.intent }
        : { source: 'unknown' as const, intent: 'unknown' as const };
    pendingAttribution = { source: 'unknown', intent: 'unknown', createdAt: 0 };
    return attribution;
};

const createId = (): string => {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
    return `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

const openDatabase = (): Promise<IDBDatabase> => {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable'));
    if (databasePromise) return databasePromise;

    databasePromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('timestamp', 'timestamp');
                store.createIndex('songId', 'songId');
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => {
                db.close();
                databasePromise = null;
            };
            resolve(db);
        };
        request.onerror = () => {
            databasePromise = null;
            reject(request.error || new Error('Unable to open listening analytics storage'));
        };
        request.onblocked = () => {
            databasePromise = null;
            reject(new Error('Listening analytics storage upgrade is blocked'));
        };
    });
    return databasePromise;
};

const persistSession = async (event: StoredListeningSession): Promise<void> => {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        store.put(event);
        const countRequest = store.count();
        countRequest.onsuccess = () => {
            const overflow = countRequest.result - MAX_STORED_EVENTS;
            if (overflow <= 0) return;
            let removed = 0;
            const cursorRequest = store.index('timestamp').openCursor();
            cursorRequest.onsuccess = () => {
                const cursor = cursorRequest.result;
                if (!cursor || removed >= overflow) return;
                cursor.delete();
                removed += 1;
                cursor.continue();
            };
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Unable to persist listening session'));
        transaction.onabort = () => reject(transaction.error || new Error('Listening session write was aborted'));
    });
};

export const hasPlayedSongBefore = (events: StoredListeningSession[], songId: string): boolean =>
    events.some((event) => event.songId === songId && event.eventType === 'listening_session' && event.durationPlayedSeconds > 0 &&
        ['completed', 'skipped', 'track_changed'].includes(event.endReason || ''));

/** Average playback speed weighted by media time, so analytics can recover real listening time. */
export const getEffectivePlaybackSpeed = (mediaSeconds: number, realSeconds: number): number =>
    mediaSeconds > 0 && realSeconds > 0 ? mediaSeconds / realSeconds : 1;

/** Ignore seek jumps, backwards seeks, and stale position callbacks. */
export const getListenedPositionDelta = (previous: number | null, current: number, maxDelta = 5): number => {
    if (previous === null || !Number.isFinite(previous) || !Number.isFinite(current)) return 0;
    const delta = current - previous;
    return delta > 0 && delta <= maxDelta ? delta : 0;
};

const persistSafely = (event: StoredListeningSession): void => {
    void persistSession(event).then(() => {
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('vibeon:listening-event-persisted'));
    }).catch((error) => {
        // Analytics is best-effort and must never interrupt playback.
        console.warn('[ListeningAnalytics] Local persistence unavailable:', error);
    });
};

const hasPreviousListeningSession = async (songId: string): Promise<boolean> => {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).index('songId').getAll(songId);
        request.onsuccess = () => resolve(hasPlayedSongBefore(request.result as StoredListeningSession[], songId));
        request.onerror = () => reject(request.error || new Error('Unable to check previous listening sessions'));
    });
};

export const startListeningSession = (
    song: Song,
    playbackSpeed = 1,
    attribution: { source: ListeningSource; intent: ListeningIntent } = consumeListeningAttribution()
): void => {
    if (activeSession) endListeningSession('track_changed');

    const imageUrl = typeof song.image === 'string'
        ? song.image
        : song.image?.[song.image.length - 1]?.url;

    const event: StoredListeningSession = {
        id: createId(),
        songId: String(song.id),
        songName: song.name || song.title || 'Unknown track',
        artistName: song.primaryArtists || song.artist || 'Unknown artist',
        albumName: typeof song.album === 'string' ? song.album : song.album?.name,
        imageUrl,
        durationPlayedSeconds: 0,
        completionPercentage: 0,
        playbackSpeed: Number.isFinite(playbackSpeed) && playbackSpeed > 0 ? playbackSpeed : 1,
        timestamp: Date.now(),
        eventType: 'listening_session',
        isReplay: playedSongIdsThisRuntime.has(String(song.id)),
        source: attribution.source,
        intent: attribution.intent,
    };

    activeSession = { event, lastPosition: null, lastPersistedDuration: 0, effectiveListeningSeconds: 0 };
    persistSafely(event);
    // Bind the event to the account active at creation time. A guest event is
    // never retroactively uploaded after a later sign-in on a shared device.
    void supabase.auth.getSession().then(({ data: { session } }) => {
        if (!session?.user || !event.ownerUserId) {
            if (!session?.user) return;
        }
        event.ownerUserId = session.user.id;
        if (activeSession?.event.id === event.id) activeSession.event.ownerUserId = session.user.id;
        persistSafely({ ...event });
    }).catch(() => undefined);

    // Hydrate replay history from previous app launches without delaying playback.
    void hasPreviousListeningSession(event.songId).then((wasPlayedBefore) => {
        if (!wasPlayedBefore || event.isReplay) return;
        event.isReplay = true;
        if (activeSession?.event.id === event.id) activeSession.event.isReplay = true;
        persistSafely({ ...event });
    }).catch((error) => {
        console.warn('[ListeningAnalytics] Could not hydrate replay history:', error);
    });
};

export const recordListeningPosition = (
    position: number,
    duration: number,
    playbackSpeed = 1,
    maxDelta = 5
): void => {
    if (!activeSession || !Number.isFinite(position) || position < 0) return;

    const session = activeSession;
    const delta = getListenedPositionDelta(session.lastPosition, position, maxDelta);
    session.lastPosition = position;
    if (delta > 0) {
        const safePlaybackSpeed = Number.isFinite(playbackSpeed) && playbackSpeed > 0 ? playbackSpeed : 1;
        session.event.durationPlayedSeconds += delta;
        session.effectiveListeningSeconds += delta / safePlaybackSpeed;
        // Preserve accurate real-time listening totals when playback speed changes mid-session.
        session.event.playbackSpeed = getEffectivePlaybackSpeed(session.event.durationPlayedSeconds, session.effectiveListeningSeconds);
    }

    if (Number.isFinite(duration) && duration > 0) {
        session.event.completionPercentage = Math.min(100, Math.max(0, (position / duration) * 100));
    }
    if (session.event.durationPlayedSeconds - session.lastPersistedDuration >= FLUSH_INTERVAL_SECONDS ||
        session.event.completionPercentage >= 99) {
        session.lastPersistedDuration = session.event.durationPlayedSeconds;
        persistSafely({ ...session.event });
    }
};

export const endListeningSession = (reason: ListeningEndReason = 'unknown'): void => {
    if (!activeSession) return;
    const session = activeSession;
    activeSession = null;
    session.event.endReason = reason;
    if (reason === 'completed' || reason === 'skipped' || reason === 'track_changed') {
        playedSongIdsThisRuntime.add(session.event.songId);
    }
    persistSafely({ ...session.event });
};

export const recordFavoriteInteraction = (song: Song): void => {
    const imageUrl = typeof song.image === 'string'
        ? song.image
        : song.image?.[song.image.length - 1]?.url;
    const event: StoredListeningSession = {
        id: `favorite-${createId()}`,
        songId: String(song.id),
        songName: song.name || song.title || 'Unknown track',
        artistName: song.primaryArtists || song.artist || 'Unknown artist',
        albumName: typeof song.album === 'string' ? song.album : song.album?.name,
        imageUrl,
        durationPlayedSeconds: 0,
        completionPercentage: 0,
        playbackSpeed: 1,
        timestamp: Date.now(),
        eventType: 'favorite_added',
        source: 'unknown',
        intent: 'intentional',
    };
    persistSafely(event);
    void supabase.auth.getSession().then(({ data: { session } }) => {
        if (!session?.user) return;
        event.ownerUserId = session.user.id;
        persistSafely({ ...event });
    }).catch(() => undefined);
};

export const getStoredListeningSessions = async (): Promise<StoredListeningSession[]> => {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
        request.onsuccess = () => resolve((request.result as StoredListeningSession[]).filter((event) => event.eventType === 'listening_session').sort((a, b) => b.timestamp - a.timestamp));
        request.onerror = () => reject(request.error || new Error('Unable to read listening sessions'));
    });
};


export const getStoredFavoriteInteractions = async (): Promise<StoredListeningSession[]> => {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
        request.onsuccess = () => resolve(
            (request.result as StoredListeningSession[])
                .filter((event) => event.eventType === 'favorite_added')
                .sort((a, b) => b.timestamp - a.timestamp)
        );
        request.onerror = () => reject(request.error || new Error('Unable to read favorite interactions'));
    });
};


/** Mark successfully uploaded events so reconnects do not resend the full local history. */
export const markListeningEventsSynced = async (eventIds: string[], userId: string, syncedAt: number): Promise<void> => {
    if (eventIds.length === 0) return;
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        eventIds.forEach((id) => {
            const request = store.get(id);
            request.onsuccess = () => {
                const event = request.result as StoredListeningSession | undefined;
                if (event?.ownerUserId === userId) store.put({ ...event, cloudSyncedAt: syncedAt });
            };
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('Unable to mark listening events as synced'));
        transaction.onabort = () => reject(transaction.error || new Error('Listening event sync marker write was aborted'));
    });
};

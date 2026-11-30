export interface PlaybackPositionSnapshot {
    songId: string | null;
    position: number;
    duration: number;
    playbackRate: number;
}

const EMPTY_SNAPSHOT: PlaybackPositionSnapshot = {
    songId: null,
    position: 0,
    duration: 0,
    playbackRate: 1,
};

let snapshot = EMPTY_SNAPSHOT;
let lastNotificationAt = 0;
const listeners = new Set<() => void>();

/**
 * A small in-memory external store for the live playback clock.
 * UI subscribers are notified at most every 200ms; track changes and seeks
 * can force an immediate notification.
 */
export const publishPlaybackPosition = (
    next: PlaybackPositionSnapshot,
    force = false,
): void => {
    const trackChanged = next.songId !== snapshot.songId;
    snapshot = {
        songId: next.songId,
        position: Number.isFinite(next.position) ? Math.max(0, next.position) : 0,
        duration: Number.isFinite(next.duration) ? Math.max(0, next.duration) : 0,
        playbackRate: Number.isFinite(next.playbackRate) && next.playbackRate > 0 ? next.playbackRate : 1,
    };

    const now = Date.now();
    if (!force && !trackChanged && now - lastNotificationAt < 200) return;
    lastNotificationAt = now;
    listeners.forEach((listener) => listener());
};

export const getPlaybackPositionSnapshot = (): PlaybackPositionSnapshot => snapshot;

export const subscribePlaybackPosition = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

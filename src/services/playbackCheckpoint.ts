const STORAGE_KEY = 'vibeon_playback_checkpoint_v1';

export interface PlaybackCheckpoint {
    songId: string;
    position: number;
    updatedAt: number;
}

export const readPlaybackCheckpoint = (): PlaybackCheckpoint | null => {
    try {
        if (typeof localStorage === 'undefined') return null;
        const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as PlaybackCheckpoint | null;
        if (!value || typeof value.songId !== 'string' || !Number.isFinite(value.position)) return null;
        // Ignore checkpoints older than seven days.
        if (!Number.isFinite(value.updatedAt) || Date.now() - value.updatedAt > 7 * 24 * 60 * 60 * 1000) return null;
        return { ...value, position: Math.max(0, value.position) };
    } catch {
        return null;
    }
};

export const savePlaybackCheckpoint = (songId: string | null | undefined, position: number): void => {
    if (!songId || !Number.isFinite(position) || position < 0) return;
    try {
        if (typeof localStorage === 'undefined') return;
        const checkpoint: PlaybackCheckpoint = { songId, position, updatedAt: Date.now() };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(checkpoint));
    } catch {
        // Playback must never fail because optional resume-position storage is unavailable.
    }
};

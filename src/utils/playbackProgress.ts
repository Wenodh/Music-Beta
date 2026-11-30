export const MAX_PROGRESS_EXTRAPOLATION_MS = 650;

/**
 * Estimates the visual playback position between authoritative media snapshots.
 * Extrapolation is deliberately capped so buffering or a lost update cannot
 * make the UI drift away from the actual decoder position.
 */
export const interpolatePlaybackPosition = (
    position: number,
    duration: number,
    playbackRate: number,
    elapsedMs: number,
): number => {
    const safePosition = Number.isFinite(position) ? Math.max(0, position) : 0;
    const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
    const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    const elapsedSeconds = Math.min(
        MAX_PROGRESS_EXTRAPOLATION_MS,
        Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0),
    ) / 1000;
    const estimated = safePosition + elapsedSeconds * safeRate;

    return safeDuration > 0 ? Math.min(safeDuration, estimated) : estimated;
};

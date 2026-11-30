import { describe, expect, it } from 'vitest';
import {
    interpolatePlaybackPosition,
    MAX_PROGRESS_EXTRAPOLATION_MS,
} from './playbackProgress';

describe('interpolatePlaybackPosition', () => {
    it('advances using the playback rate between snapshots', () => {
        expect(interpolatePlaybackPosition(10, 100, 1.5, 400)).toBeCloseTo(10.6);
    });

    it('caps extrapolation so a stalled stream cannot drift indefinitely', () => {
        expect(interpolatePlaybackPosition(10, 100, 1, 5000)).toBeCloseTo(
            10 + MAX_PROGRESS_EXTRAPOLATION_MS / 1000,
        );
    });

    it('never advances beyond the track duration', () => {
        expect(interpolatePlaybackPosition(9.9, 10, 2, 650)).toBe(10);
    });

    it('normalizes invalid snapshots safely', () => {
        expect(interpolatePlaybackPosition(Number.NaN, 0, 0, Number.NaN)).toBe(0);
    });
});

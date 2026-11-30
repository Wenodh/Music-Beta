import { describe, expect, it } from 'vitest';
import {
    interpolatePlaybackPosition,
    MAX_PROGRESS_EXTRAPOLATION_MS,
    isPlaybackSnapshotStalled,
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

describe('isPlaybackSnapshotStalled', () => {
    it('detects a decoder that stops advancing', () => {
        expect(isPlaybackSnapshotStalled(12, 12, 500, 1)).toBe(true);
    });

    it('does not flag normal playback progress', () => {
        expect(isPlaybackSnapshotStalled(12, 12.45, 500, 1)).toBe(false);
    });

    it('does not treat a backward seek as buffering', () => {
        expect(isPlaybackSnapshotStalled(30, 8, 500, 1)).toBe(false);
    });

    it('ignores snapshots that arrive too close together', () => {
        expect(isPlaybackSnapshotStalled(12, 12, 100, 1)).toBe(false);
    });
});

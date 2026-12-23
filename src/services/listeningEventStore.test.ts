import { describe, expect, it } from 'vitest';
import { getListenedPositionDelta } from './listeningEventStore';

describe('getListenedPositionDelta', () => {
    it('counts forward playback position changes', () => {
        expect(getListenedPositionDelta(12, 14)).toBe(2);
    });

    it('does not count the initial position as listening time', () => {
        expect(getListenedPositionDelta(null, 12)).toBe(0);
    });

    it('ignores forward seeks and stale callbacks', () => {
        expect(getListenedPositionDelta(12, 40)).toBe(0);
        expect(getListenedPositionDelta(12, 11)).toBe(0);
    });

    it('supports the slower native position polling interval', () => {
        expect(getListenedPositionDelta(12, 27, 20)).toBe(15);
    });
});

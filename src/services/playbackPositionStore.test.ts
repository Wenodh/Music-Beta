import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    getPlaybackPositionSnapshot,
    publishPlaybackPosition,
    subscribePlaybackPosition,
} from './playbackPositionStore';

describe('playbackPositionStore', () => {
    afterEach(() => {
        vi.useRealTimers();
        publishPlaybackPosition({ songId: null, position: 0, duration: 0, playbackRate: 1 }, true);
    });

    it('publishes live positions to subscribers', () => {
        const listener = vi.fn();
        const unsubscribe = subscribePlaybackPosition(listener);

        publishPlaybackPosition({ songId: 'track-1', position: 12, duration: 180, playbackRate: 1 }, true);

        expect(listener).toHaveBeenCalledTimes(1);
        expect(getPlaybackPositionSnapshot()).toEqual({
            songId: 'track-1',
            position: 12,
            duration: 180,
            playbackRate: 1,
        });
        unsubscribe();
    });

    it('throttles high-frequency position notifications', () => {
        vi.useFakeTimers();
        const listener = vi.fn();
        const unsubscribe = subscribePlaybackPosition(listener);

        publishPlaybackPosition({ songId: 'track-2', position: 1, duration: 100, playbackRate: 1 }, true);
        publishPlaybackPosition({ songId: 'track-2', position: 1.05, duration: 100, playbackRate: 1 });
        expect(listener).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(201);
        publishPlaybackPosition({ songId: 'track-2', position: 1.3, duration: 100, playbackRate: 1 });
        expect(listener).toHaveBeenCalledTimes(2);
        expect(getPlaybackPositionSnapshot().position).toBe(1.3);
        unsubscribe();
    });

    it('notifies immediately when the active track changes', () => {
        const listener = vi.fn();
        const unsubscribe = subscribePlaybackPosition(listener);

        publishPlaybackPosition({ songId: 'track-3', position: 0, duration: 120, playbackRate: 1 });
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
    });
});

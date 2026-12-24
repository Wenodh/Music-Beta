import { describe, expect, it } from 'vitest';
import { belongsToListeningAccount, consumeListeningAttribution, getEffectivePlaybackSpeed, getListenedPositionDelta, hasPlayedSongBefore, setNextListeningAttribution } from './listeningEventStore';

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


describe('getEffectivePlaybackSpeed', () => {
    it('preserves real listening time across playback speed changes', () => {
        // 60 media seconds at 1x plus 60 at 2x takes 90 real seconds.
        expect(getEffectivePlaybackSpeed(120, 90)).toBeCloseTo(4 / 3);
    });

    it('falls back to normal speed when there is no measured duration', () => {
        expect(getEffectivePlaybackSpeed(0, 0)).toBe(1);
    });
});


describe('hasPlayedSongBefore', () => {
    const events = [
        { songId: 'track-1', eventType: 'listening_session', durationPlayedSeconds: 42, endReason: 'completed' },
        { songId: 'track-2', eventType: 'favorite_added', durationPlayedSeconds: 0 },
        { songId: 'track-3', eventType: 'listening_session', durationPlayedSeconds: 0, endReason: 'completed' },
        { songId: 'track-4', eventType: 'listening_session', durationPlayedSeconds: 42, endReason: 'paused' },
        { songId: 'track-5', eventType: 'listening_session', durationPlayedSeconds: 42, endReason: 'interrupted' },
    ] as any[];

    it('recognises a track listened to in a previous app session', () => {
        expect(hasPlayedSongBefore(events, 'track-1')).toBe(true);
    });

    it('does not treat favourites or zero-duration sessions as previous listens', () => {
        expect(hasPlayedSongBefore(events, 'track-2')).toBe(false);
        expect(hasPlayedSongBefore(events, 'track-3')).toBe(false);
        expect(hasPlayedSongBefore(events, 'track-4')).toBe(false);
        expect(hasPlayedSongBefore(events, 'track-5')).toBe(false);
    });
});


describe('listening attribution', () => {
    it('consumes source and intent once so they cannot leak into the next track', () => {
        setNextListeningAttribution('search', 'intentional');
        expect(consumeListeningAttribution()).toEqual({ source: 'search', intent: 'intentional' });
        expect(consumeListeningAttribution()).toEqual({ source: 'unknown', intent: 'unknown' });
    });
});


describe('listening event account isolation', () => {
    const event = { ownerUserId: 'account-a' } as any;

    it('allows syncing only to the account that owned the event at creation', () => {
        expect(belongsToListeningAccount(event, 'account-a')).toBe(true);
        expect(belongsToListeningAccount(event, 'account-b')).toBe(false);
        expect(belongsToListeningAccount(event, null)).toBe(false);
    });

    it('keeps events created as a guest local after a later sign-in', () => {
        expect(belongsToListeningAccount({} as any, 'account-a')).toBe(false);
    });
});

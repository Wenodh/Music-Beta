import { describe, expect, it } from 'vitest';
import type { StoredListeningSession } from './listeningEventStore';
import {
    buildTasteProfile,
    filterEventsForProfileScope,
    mergeTasteEvents,
    rankRecommendationCandidates,
} from './recommendationTasteService';

const event = (overrides: Partial<StoredListeningSession>): StoredListeningSession => ({
    id: 'event-1',
    songId: 'song-1',
    songName: 'Track',
    artistName: 'Artist A',
    durationPlayedSeconds: 180,
    completionPercentage: 100,
    playbackSpeed: 1,
    timestamp: 1_000_000,
    eventType: 'listening_session',
    source: 'home',
    intent: 'intentional',
    endReason: 'completed',
    ...overrides,
});

describe('taste profile event scope', () => {
    it('keeps guest events local and excludes them from signed-in profiles', () => {
        const events = [
            event({ id: 'guest', ownerUserId: undefined }),
            event({ id: 'account-a', ownerUserId: 'user-a' }),
            event({ id: 'account-b', ownerUserId: 'user-b' }),
        ];
        expect(filterEventsForProfileScope(events, null).map((item) => item.id)).toEqual(['guest']);
        expect(filterEventsForProfileScope(events, 'user-a').map((item) => item.id)).toEqual(['account-a']);
    });

    it('merges local and cloud copies by event ID without double counting', () => {
        const local = event({ id: 'same', songName: 'Local copy' });
        const cloud = event({ id: 'same', songName: 'Cloud copy', ownerUserId: 'user-a' });
        const merged = mergeTasteEvents([local], [cloud]);
        expect(merged).toHaveLength(1);
        expect(merged[0].songName).toBe('Cloud copy');
    });
});

describe('buildTasteProfile', () => {
    it('gives stronger preference to completed and replayed listening and favourites', () => {
        const now = 1_000_000;
        const profile = buildTasteProfile([
            event({ id: 'a1', songId: 'a1', artistName: 'Artist A', isReplay: true }),
            event({ id: 'a2', songId: 'a2', artistName: 'Artist A', isReplay: true }),
            event({ id: 'b1', songId: 'b1', artistName: 'Artist B', durationPlayedSeconds: 15, completionPercentage: 5, endReason: 'skipped' }),
            event({ id: 'fav', songId: 'fav', artistName: 'Artist C', eventType: 'favorite_added', durationPlayedSeconds: 0 }),
        ], now);

        expect(profile.artistScores['artist a']).toBeGreaterThan(profile.artistScores['artist b']);
        expect(profile.artistScores['artist c']).toBeGreaterThan(0);
        expect(profile.confidence).toBeGreaterThan(0);
    });

    it('discounts autoplay compared with intentional listening', () => {
        const profile = buildTasteProfile([
            event({ id: 'intentional', songId: 'intentional', artistName: 'Intentional Artist', intent: 'intentional' }),
            event({ id: 'autoplay', songId: 'autoplay', artistName: 'Autoplay Artist', intent: 'autoplay' }),
        ], 1_000_000);
        expect(profile.artistScores['intentional artist']).toBeGreaterThan(profile.artistScores['autoplay artist']);
    });

    it('decays old signals and reports low confidence for sparse history', () => {
        const recent = buildTasteProfile([event({ timestamp: 1_000_000 })], 1_000_000);
        const old = buildTasteProfile([event({ timestamp: 1_000_000 })], 1_000_000 + 365 * 86_400_000);
        expect(recent.confidence).toBeGreaterThan(old.confidence);
        expect(recent.distinctTrackCount).toBe(1);
    });
});

describe('rankRecommendationCandidates', () => {
    const candidates = [
        { id: '1', primaryArtists: 'Artist B' },
        { id: '2', primaryArtists: 'Artist A' },
        { id: '3', primaryArtists: 'Artist C' },
    ];

    it('moves familiar artists up when the profile has sufficient evidence', () => {
        const profile = {
            artistScores: { 'artist a': 1, 'artist b': 0.1 },
            confidence: 1,
            evidenceCount: 12,
            distinctTrackCount: 8,
        };
        expect(rankRecommendationCandidates(candidates, profile)[0].id).toBe('2');
    });

    it('keeps provider order when there is no profile confidence', () => {
        expect(rankRecommendationCandidates(candidates, null).map((song) => song.id)).toEqual(['1', '2', '3']);
    });

    it('excludes recently played songs when a recent set is supplied', () => {
        const profile = { artistScores: { 'artist a': 1 }, confidence: 1, evidenceCount: 10, distinctTrackCount: 8 };
        expect(rankRecommendationCandidates(candidates, profile, new Set(['2'])).map((song) => song.id)).not.toContain('2');
    });
});

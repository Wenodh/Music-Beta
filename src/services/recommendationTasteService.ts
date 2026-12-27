import {
    getStoredFavoriteInteractions,
    getStoredListeningSessions,
    type StoredListeningSession,
} from './listeningEventStore';

export interface TasteProfile {
    artistScores: Record<string, number>;
    confidence: number;
    evidenceCount: number;
    distinctTrackCount: number;
}

const normalizeArtist = (value: unknown): string =>
    typeof value === 'string' ? value.trim().toLocaleLowerCase() : '';

const getArtist = (song: any): string =>
    normalizeArtist(song?.primaryArtists || song?.artist || song?.subtitle);

export const buildTasteProfile = (
    events: StoredListeningSession[],
    now = Date.now()
): TasteProfile => {
    const artistTotals = new Map<string, number>();
    const distinctTracks = new Set<string>();
    let evidenceCount = 0;
    let totalEvidenceWeight = 0;

    for (const event of events) {
        const artist = normalizeArtist(event.artistName);
        if (!artist) continue;
        const ageDays = Math.max(0, (now - event.timestamp) / 86_400_000);
        const recency = Math.pow(0.5, ageDays / 45);
        let weight = 0;

        if (event.eventType === 'favorite_added') {
            weight = 3 * recency;
            distinctTracks.add(event.songId);
        } else if (event.eventType === 'listening_session' && event.durationPlayedSeconds > 0) {
            const listenedMinutes = Math.min(event.durationPlayedSeconds, 240) / 60;
            const completion = Math.min(100, Math.max(0, event.completionPercentage)) / 100;
            weight = Math.sqrt(listenedMinutes) * (0.25 + completion * 0.75) * recency;
            if (event.isReplay) weight *= 1.35;
            if (event.intent === 'autoplay') weight *= 0.5;
            else if (event.intent === 'unknown') weight *= 0.75;
            if (event.endReason === 'skipped' && event.durationPlayedSeconds < 20) {
                weight -= 0.5 * recency;
            }
            distinctTracks.add(event.songId);
            evidenceCount += 1;
        }

        if (weight !== 0) {
            artistTotals.set(artist, (artistTotals.get(artist) ?? 0) + weight);
            totalEvidenceWeight += Math.abs(weight);
            if (event.eventType === 'favorite_added') evidenceCount += 1;
        }
    }

    const maxScore = Math.max(0, ...artistTotals.values());
    const artistScores: Record<string, number> = {};
    if (maxScore > 0) {
        artistTotals.forEach((score, artist) => {
            artistScores[artist] = Math.max(0, score) / maxScore;
        });
    }

    const evidenceConfidence = Math.min(1, Math.log1p(totalEvidenceWeight) / Math.log1p(24));
    const coverageConfidence = Math.min(1, distinctTracks.size / 8);
    const confidence = Math.min(1, evidenceConfidence * (0.35 + coverageConfidence * 0.65));

    return {
        artistScores,
        confidence,
        evidenceCount,
        distinctTrackCount: distinctTracks.size,
    };
};

export const rankRecommendationCandidates = <T>(
    candidates: T[],
    profile: TasteProfile | null,
    recentSongIds: Set<string> = new Set()
): T[] => {
    if (!profile || profile.confidence <= 0 || candidates.length < 2) return candidates;

    const scored = candidates
        .map((song, index) => ({
            song,
            index,
            id: String((song as any)?.id ?? ''),
            artist: getArtist(song),
            affinity: profile.artistScores[getArtist(song)] ?? 0,
        }))
        .filter((candidate) => !candidate.id || !recentSongIds.has(candidate.id))
        .sort((a, b) => {
            const aScore = a.affinity * profile.confidence * 0.75 + (1 / (a.index + 1)) * 0.001;
            const bScore = b.affinity * profile.confidence * 0.75 + (1 / (b.index + 1)) * 0.001;
            return bScore - aScore;
        });

    // Greedy artist diversity: do not let one favourite artist dominate the top rows.
    const ranked: typeof scored = [];
    const remaining = [...scored];
    while (remaining.length) {
        const previousArtistCount = new Map<string, number>();
        ranked.slice(-4).forEach((item) => {
            if (item.artist) previousArtistCount.set(item.artist, (previousArtistCount.get(item.artist) ?? 0) + 1);
        });
        const nextIndex = remaining.findIndex((item) =>
            !item.artist || (previousArtistCount.get(item.artist) ?? 0) < 2
        );
        ranked.push(remaining.splice(nextIndex < 0 ? 0 : nextIndex, 1)[0]);
    }

    return ranked.map((item) => item.song);
};

export const getLocalTasteProfile = async (): Promise<TasteProfile> => {
    const [sessions, favorites] = await Promise.all([
        getStoredListeningSessions(),
        getStoredFavoriteInteractions(),
    ]);
    return buildTasteProfile([...sessions, ...favorites]);
};

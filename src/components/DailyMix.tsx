import React, { useState, useEffect } from 'react';
import { useAppSelector, useAppDispatch } from '../hooks/redux';
import Slider from './Slider';
import { suggestions } from '../constants';
import { motion } from 'framer-motion';
import { setDailyMix } from '../features/musicplayer/musicPlayerSlice';
import { musicApiService } from '../services/musicApiService';
import { getLocalTasteProfile, rankRecommendationCandidates } from '../services/recommendationTasteService';

const DailyMix: React.FC = () => {
    const dispatch = useAppDispatch();
    const { recentlyPlayed, dailyMix, lastDailyMixUpdate } = useAppSelector((state) => state.musicPlayer);
    const [loading, setLoading] = useState(false);
    const COOLDOWN = 30 * 60 * 1000; // 30 minutes cooldown

    useEffect(() => {
        if (!recentlyPlayed?.length) return;
        if (dailyMix?.length && Date.now() - lastDailyMixUpdate < COOLDOWN) return;

        const controller = new AbortController();
        let mounted = true;

        const fetchMix = async () => {
            setLoading(true);
            let tasteProfile = null;
            try {
                tasteProfile = await getLocalTasteProfile();
            } catch {
                // Local analytics may be unavailable (for example, in private browsing).
                // Daily Mix must still work with its provider-based fallback ranking.
            }
            try {
                // Seed from the three most recent tracks; the API service deduplicates
                // identical requests and caches each seed's recommendation response.
                const baseSongs = recentlyPlayed.slice(0, 3);
                const results = await Promise.allSettled(baseSongs.map((song) => {
                    const fullUrl = suggestions(song.id);
                    const path = fullUrl.replace(/https?:\/\/[^/]+/, '');
                    return musicApiService.fetchWithFallback(path, {
                        timeout: 6000,
                        signal: controller.signal,
                    }, undefined, { staleWhileRevalidate: true });
                }));

                if (controller.signal.aborted) return;

                const buildMix = (responses: any[]) => {
                    const candidates = new Map<string, { track: any; seedMatches: number; firstSeen: number }>();
                    let position = 0;

                    responses.forEach(response => {
                        if (!response) return;
                        const payload = response.data;
                        const tracks = payload?.data?.results || payload?.data?.songs ||
                            payload?.results || payload?.songs || (Array.isArray(payload?.data) ? payload.data : []);
                        if (!Array.isArray(tracks)) return;
                        const seenInSeed = new Set<string>();

                        tracks.forEach((track: any) => {
                            if (!track?.id) return;
                            const id = String(track.id);
                            if (seenInSeed.has(id)) return;
                            seenInSeed.add(id);
                            const existing = candidates.get(id);
                            if (existing) {
                                existing.seedMatches += 1;
                            } else {
                                candidates.set(id, { track, seedMatches: 1, firstSeen: position });
                            }
                            position += 1;
                        });
                    });

                    const recentlyPlayedIds = new Set(recentlyPlayed.slice(0, 20).map(song => String(song.id)));
                    const providerRanked = [...candidates.entries()]
                        .filter(([id]) => !recentlyPlayedIds.has(id))
                        .sort((a, b) =>
                            b[1].seedMatches - a[1].seedMatches ||
                            a[1].firstSeen - b[1].firstSeen
                        )
                        .slice(0, 20)
                        .map(([, candidate]) => candidate.track);
                    return rankRecommendationCandidates(providerRanked, tasteProfile);
                };

                const currentResponses = results.map(result => result.status === 'fulfilled' ? result.value : null);
                const initialMix = buildMix(currentResponses);
                if (mounted && initialMix.length) {
                    dispatch(setDailyMix({ songs: initialMix, timestamp: Date.now() }));
                }

                const refreshes = results.map((result, index) => {
                    if (result.status !== 'fulfilled' || !result.value.refreshPromise) return null;
                    return result.value.refreshPromise.then(freshResponse => {
                        currentResponses[index] = freshResponse;
                    });
                }).filter(Boolean) as Promise<void>[];

                if (refreshes.length) {
                    void Promise.allSettled(refreshes).then(() => {
                        if (!mounted || controller.signal.aborted) return;
                        const refreshedMix = buildMix(currentResponses);
                        if (refreshedMix.length) {
                            dispatch(setDailyMix({ songs: refreshedMix, timestamp: Date.now() }));
                        }
                    });
                }
            } catch (error: any) {
                if (error?.name !== 'CanceledError' && !controller.signal.aborted) {
                    console.error('Error fetching Daily Mix:', error);
                }
            } finally {
                if (mounted && !controller.signal.aborted) setLoading(false);
            }
        };

        void fetchMix();
        return () => {
            mounted = false;
            controller.abort();
        };
    }, [recentlyPlayed, dailyMix, lastDailyMixUpdate, dispatch]);

    const itemVariants = {
        hidden: { y: 20, opacity: 0 },
        visible: { y: 0, opacity: 1 }
    };

    if (loading || !dailyMix || dailyMix.length === 0) return null;

    return (
        <motion.div
            variants={itemVariants}
            className="mb-8 sm:mb-12"
        >
            <Slider data={dailyMix} title="Made For You · Daily Mix" source="daily_mix" />
        </motion.div>
    );
};

export default DailyMix;

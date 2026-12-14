import React, { useState, useEffect, Suspense, lazy } from 'react';
import { useAppSelector } from '../hooks/redux';
import { IoGlobeOutline } from 'react-icons/io5';
import { musicApiService } from '../services/musicApiService';
import { Song } from '../types/music';

const GlobeScene = lazy(() => import('../components/globe/GlobeScene'));

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_GLOBE_SONGS = 220;
const globeSongCache = new Map<string, { songs: Song[]; expiresAt: number }>();

const mergeSongs = (current: Song[], incoming: Song[]): Song[] => {
    const byId = new Map(current.map(song => [song.id, song]));
    incoming.forEach(song => {
        if (song?.id && !byId.has(song.id)) byId.set(song.id, song);
    });
    return Array.from(byId.values()).slice(0, MAX_GLOBE_SONGS);
};

const SongGlobe: React.FC = () => {
    const { language } = useAppSelector((state) => state.language);
    const { recentlyPlayed } = useAppSelector((state) => state.musicPlayer);
    const [activeCategory, setActiveCategory] = useState(language);
    const [isTrendingMode, setIsTrendingMode] = useState(true);
    const [apiSongs, setApiSongs] = useState<Song[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);

    useEffect(() => {
        if (isTrendingMode) setActiveCategory(language);
    }, [language, isTrendingMode]);

    useEffect(() => {
        const controller = new AbortController();
        let isActive = true;
        const cacheKey = activeCategory.trim().toLowerCase();
        const cached = globeSongCache.get(cacheKey);

        setLoadError(false);
        if (cached && cached.expiresAt > Date.now()) {
            setApiSongs(cached.songs);
            setLoading(false);
            return () => controller.abort();
        }

        setApiSongs([]);
        setLoading(true);

        // Three focused searches replace eleven paginated requests. Results are
        // merged as each request completes so the globe can populate progressively.
        const queries = ['Top Hits', 'Trending', 'New Songs'];
        const collected: Song[] = [];
        let completed = 0;

        const requests = queries.map(async query => {
            const endpoint = `/api/search/songs?query=${encodeURIComponent(`${activeCategory} ${query}`)}&page=0&limit=40`;
            try {
                const response = await musicApiService.fetchWithFallback(endpoint, {
                    signal: controller.signal,
                    timeout: 8000
                });
                if (!isActive) return;

                const results = response?.data?.results || response?.results || [];
                const validSongs = Array.isArray(results) ? results.filter((song: Song) => song?.id) : [];
                collected.push(...validSongs);
                setApiSongs(current => mergeSongs(current, validSongs));
            } catch (error: any) {
                if (error?.name !== 'AbortError' && error?.code !== 'ERR_CANCELED' && isActive) {
                    console.warn(`Globe ${query.toLowerCase()} search failed:`, error);
                }
            } finally {
                completed += 1;
                if (isActive && completed === queries.length) {
                    const discoveredSongs = mergeSongs([], collected);
                    if (discoveredSongs.length) {
                        globeSongCache.set(cacheKey, {
                            songs: discoveredSongs,
                            expiresAt: Date.now() + CACHE_TTL_MS
                        });
                    } else {
                        setLoadError(true);
                    }
                    setLoading(false);
                }
            }
        });

        void Promise.allSettled(requests);

        return () => {
            isActive = false;
            controller.abort();
        };
    }, [activeCategory]);

    const songs = React.useMemo(() => {
        const recent = recentlyPlayed.map(song => ({ ...song, globeType: 'recent' }));
        const discovered = apiSongs.map(song => ({
            ...song,
            globeType: activeCategory.toLowerCase() === 'trending' ? 'trending' : 'normal'
        }));
        return mergeSongs(recent, discovered);
    }, [recentlyPlayed, apiSongs, activeCategory]);

    return (
        <div className="fixed inset-0 z-0 bg-black overflow-hidden pt-0 md:pt-0">
            <div className="absolute top-32 left-4 z-10 pointer-events-none">
                <div className="flex items-center gap-2 mb-1">
                    <div className="p-1.5 bg-primary/10 rounded-lg text-primary backdrop-blur-md border border-white/10">
                        <IoGlobeOutline className="text-lg sm:text-xl" />
                    </div>
                    <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-white drop-shadow-lg">Song Globe</h1>
                </div>
                <p className="text-[10px] sm:text-sm text-gray-400 leading-tight max-w-xs mb-4">
                    Explore a world of music. Rotate the globe to discover {activeCategory} hits.
                </p>

                <div className="flex flex-wrap gap-2 pointer-events-auto max-w-[280px] sm:max-w-md">
                    {['Trending', 'Telugu', 'Hindi', 'Punjabi', 'English', 'Tamil'].map(cat => (
                        <button
                            key={cat}
                            type="button"
                            aria-pressed={cat === 'Trending' ? isTrendingMode : !isTrendingMode && activeCategory === cat}
                            onClick={() => {
                                if (cat === 'Trending') {
                                    setIsTrendingMode(true);
                                    setActiveCategory(language);
                                } else {
                                    setIsTrendingMode(false);
                                    setActiveCategory(cat);
                                }
                            }}
                            className={`px-3 py-1 rounded-full border text-[10px] sm:text-xs font-medium transition-all duration-300 backdrop-blur-md ${
                                (cat === 'Trending' && isTrendingMode) || (!isTrendingMode && activeCategory === cat)
                                ? 'bg-primary border-primary text-black'
                                : 'bg-black/20 border-white/10 text-white/60 hover:bg-black/40'
                            }`}
                        >
                            {cat}
                        </button>
                    ))}
                </div>
            </div>

            <Suspense fallback={
                <div className="flex items-center justify-center h-full text-white">
                    <div className="flex flex-col items-center gap-4">
                        <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin" />
                        <p className="text-sm font-medium animate-pulse">Initializing Virtual World...</p>
                    </div>
                </div>
            }>
                <GlobeScene songs={songs} />
            </Suspense>

            {loading && (
                <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-10 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 text-xs text-white/70 backdrop-blur-md" role="status">
                    Discovering music…
                </div>
            )}
            {!loading && loadError && songs.length === 0 && (
                <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-10 rounded-xl border border-white/10 bg-black/75 px-4 py-3 text-center text-xs text-white/80 backdrop-blur-md">
                    Music discovery is temporarily unavailable. Try another category.
                </div>
            )}
        </div>
    );
};

export default SongGlobe;

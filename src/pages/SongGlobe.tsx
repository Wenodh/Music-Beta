import React, { useState, useEffect, Suspense, lazy, useMemo } from 'react';
import { useAppSelector } from '../hooks/redux';
import { IoGlobeOutline, IoSearchOutline, IoCloseCircle } from 'react-icons/io5';
import { musicApiService } from '../services/musicApiService';
import { Song } from '../types/music';
import {
    buildGlobeQueries,
    GLOBE_COUNTRIES,
    GLOBE_GENRES,
    GLOBE_REGIONS,
    mergeGlobeSongs,
} from '../utils/globeDiscovery';

const GlobeScene = lazy(() => import('../components/globe/GlobeScene'));

const CACHE_TTL_MS = 10 * 60 * 1000;
const globeSongCache = new Map<string, { songs: Song[]; expiresAt: number }>();

const SongGlobe: React.FC = () => {
    const { language } = useAppSelector((state) => state.language);
    const { recentlyPlayed } = useAppSelector((state) => state.musicPlayer);
    const [activeCategory, setActiveCategory] = useState(language);
    const [isTrendingMode, setIsTrendingMode] = useState(true);
    const [region, setRegion] = useState('');
    const [country, setCountry] = useState('');
    const [genre, setGenre] = useState('');
    const [searchInput, setSearchInput] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [apiSongs, setApiSongs] = useState<Song[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);

    useEffect(() => {
        if (isTrendingMode) setActiveCategory(language);
    }, [language, isTrendingMode]);

    // Debounce free-text discovery so typing does not generate a request per key.
    useEffect(() => {
        const timer = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 350);
        return () => window.clearTimeout(timer);
    }, [searchInput]);

    const queries = useMemo(() => buildGlobeQueries({
        category: activeCategory,
        isTrendingMode,
        region,
        country,
        genre,
        search: debouncedSearch,
    }), [activeCategory, isTrendingMode, region, country, genre, debouncedSearch]);

    useEffect(() => {
        const controller = new AbortController();
        let isActive = true;
        const cacheKey = queries.join('|').toLowerCase();
        const cached = globeSongCache.get(cacheKey);

        setLoadError(false);
        if (cached && cached.expiresAt > Date.now()) {
            setApiSongs(cached.songs);
            setLoading(false);
            return () => controller.abort();
        }

        setApiSongs([]);
        setLoading(true);
        let completed = 0;
        const collected: Song[] = [];

        // Three focused searches, streamed into the globe as each one completes.
        const requests = queries.map(async (query) => {
            const endpoint = `/api/search/songs?query=${encodeURIComponent(query)}&page=0&limit=40`;
            try {
                const response = await musicApiService.fetchWithFallback(endpoint, {
                    signal: controller.signal,
                    timeout: 8000,
                });
                if (!isActive) return;

                // fetchWithFallback wraps provider payloads in ApiResponse.data.
                const results = response?.data?.data?.results
                    || response?.data?.results
                    || response?.data?.data?.songs
                    || response?.data?.songs
                    || response?.results
                    || [];
                const validSongs = Array.isArray(results)
                    ? results.filter((song: Song) => song?.id)
                    : [];

                collected.push(...validSongs);
                setApiSongs(current => mergeGlobeSongs(current, validSongs));
            } catch (error: any) {
                if (error?.name !== 'AbortError' && error?.code !== 'ERR_CANCELED' && isActive) {
                    console.warn('[SongGlobe] Discovery request failed:', error);
                }
            } finally {
                completed += 1;
                if (isActive && completed === queries.length) {
                    const discoveredSongs = mergeGlobeSongs([], collected);
                    if (discoveredSongs.length) {
                        globeSongCache.set(cacheKey, {
                            songs: discoveredSongs,
                            expiresAt: Date.now() + CACHE_TTL_MS,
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
    }, [queries]);

    const songs = useMemo(() => {
        const recent = recentlyPlayed.map(song => ({ ...song, globeType: 'recent' }));
        const discovered = apiSongs.map(song => ({
            ...song,
            globeType: isTrendingMode && !debouncedSearch ? 'trending' : 'normal',
        }));
        return mergeGlobeSongs(recent, discovered);
    }, [recentlyPlayed, apiSongs, isTrendingMode, debouncedSearch]);

    const resetFilters = () => {
        setRegion('');
        setCountry('');
        setGenre('');
        setSearchInput('');
        setDebouncedSearch('');
        setIsTrendingMode(true);
        setActiveCategory(language);
    };

    const selectClass = "min-w-0 w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-2 text-[11px] text-white outline-none focus:border-primary/70";

    return (
        <div className="fixed inset-0 z-0 bg-black overflow-hidden">
            <div className="absolute top-24 left-3 right-3 sm:left-5 sm:right-auto z-10 w-auto sm:w-[360px] pointer-events-none">
                <div className="flex items-center gap-2 mb-1">
                    <div className="p-1.5 bg-primary/10 rounded-lg text-primary backdrop-blur-md border border-white/10">
                        <IoGlobeOutline className="text-lg sm:text-xl" />
                    </div>
                    <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-white drop-shadow-lg">Song Globe</h1>
                    <span className="ml-auto sm:ml-0 rounded-full bg-white/10 px-2 py-1 text-[9px] text-white/60">
                        {songs.length} tracks
                    </span>
                </div>
                <p className="text-[10px] sm:text-xs text-gray-400 leading-tight max-w-xs mb-3">
                    Discover music across countries, regions and genres.
                </p>

                <div className="pointer-events-auto rounded-2xl border border-white/10 bg-black/55 p-3 shadow-xl backdrop-blur-xl">
                    <label className="sr-only" htmlFor="globe-search">Search songs, artists or moods</label>
                    <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3">
                        <IoSearchOutline className="shrink-0 text-white/50" />
                        <input
                            id="globe-search"
                            type="search"
                            value={searchInput}
                            onChange={event => setSearchInput(event.target.value)}
                            placeholder="Search songs, artists or moods"
                            className="min-w-0 flex-1 bg-transparent py-2.5 text-xs text-white outline-none placeholder:text-white/40"
                        />
                        {searchInput && (
                            <button type="button" onClick={() => setSearchInput('')} aria-label="Clear search" className="text-white/50 hover:text-white">
                                <IoCloseCircle />
                            </button>
                        )}
                    </div>

                    <div className="mt-2 grid grid-cols-3 gap-2">
                        <label className="min-w-0">
                            <span className="mb-1 block text-[9px] uppercase tracking-wider text-white/45">Region</span>
                            <select aria-label="Filter by region" value={region} onChange={event => setRegion(event.target.value)} className={selectClass}>
                                {GLOBE_REGIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                            </select>
                        </label>
                        <label className="min-w-0">
                            <span className="mb-1 block text-[9px] uppercase tracking-wider text-white/45">Country</span>
                            <select aria-label="Filter by country" value={country} onChange={event => setCountry(event.target.value)} className={selectClass}>
                                {GLOBE_COUNTRIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                            </select>
                        </label>
                        <label className="min-w-0">
                            <span className="mb-1 block text-[9px] uppercase tracking-wider text-white/45">Genre</span>
                            <select aria-label="Filter by genre" value={genre} onChange={event => setGenre(event.target.value)} className={selectClass}>
                                {GLOBE_GENRES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                            </select>
                        </label>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                        {['Trending', 'Telugu', 'Hindi', 'Punjabi', 'English', 'Tamil'].map(cat => {
                            const active = cat === 'Trending'
                                ? isTrendingMode
                                : !isTrendingMode && activeCategory === cat;
                            return (
                                <button
                                    key={cat}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => {
                                        if (cat === 'Trending') {
                                            setIsTrendingMode(true);
                                            setActiveCategory(language);
                                        } else {
                                            setIsTrendingMode(false);
                                            setActiveCategory(cat);
                                        }
                                    }}
                                    className={`rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors ${
                                        active
                                            ? 'border-primary bg-primary text-black'
                                            : 'border-white/10 bg-white/5 text-white/65 hover:bg-white/10'
                                    }`}
                                >
                                    {cat}
                                </button>
                            );
                        })}
                        {(region || country || genre || searchInput) && (
                            <button type="button" onClick={resetFilters} className="ml-auto rounded-full px-2 py-1 text-[10px] text-primary hover:bg-primary/10">
                                Reset filters
                            </button>
                        )}
                    </div>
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
                    Discovering {country || region || genre || (debouncedSearch ? 'matching' : activeCategory)} music…
                </div>
            )}
            {!loading && loadError && songs.length === 0 && (
                <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-10 rounded-xl border border-white/10 bg-black/75 px-4 py-3 text-center text-xs text-white/80 backdrop-blur-md" role="status">
                    Music discovery is temporarily unavailable. Try another search or filter.
                </div>
            )}
        </div>
    );
};

export default SongGlobe;

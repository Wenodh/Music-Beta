import type { Song } from '../types/music';

export const GLOBE_REGIONS = [
    { value: '', label: 'Worldwide', query: '' },
    { value: 'South Asia', label: 'South Asia', query: 'South Asian' },
    { value: 'East Asia', label: 'East Asia', query: 'East Asian' },
    { value: 'Southeast Asia', label: 'Southeast Asia', query: 'Southeast Asian' },
    { value: 'Africa', label: 'Africa', query: 'African' },
    { value: 'Europe', label: 'Europe', query: 'European' },
    { value: 'Latin America', label: 'Latin America', query: 'Latin American' },
    { value: 'Middle East', label: 'Middle East', query: 'Middle Eastern' },
    { value: 'North America', label: 'North America', query: 'North American' },
] as const;

export const GLOBE_COUNTRIES = [
    { value: '', label: 'All countries' },
    { value: 'India', label: 'India' },
    { value: 'South Korea', label: 'South Korea' },
    { value: 'Japan', label: 'Japan' },
    { value: 'Indonesia', label: 'Indonesia' },
    { value: 'Nigeria', label: 'Nigeria' },
    { value: 'South Africa', label: 'South Africa' },
    { value: 'Brazil', label: 'Brazil' },
    { value: 'Mexico', label: 'Mexico' },
    { value: 'United Kingdom', label: 'United Kingdom' },
    { value: 'United States', label: 'United States' },
    { value: 'France', label: 'France' },
    { value: 'Egypt', label: 'Egypt' },
] as const;

export const GLOBE_GENRES = [
    { value: '', label: 'All genres' },
    { value: 'Pop', label: 'Pop' },
    { value: 'Hip Hop', label: 'Hip-hop' },
    { value: 'Rock', label: 'Rock' },
    { value: 'Electronic', label: 'Electronic' },
    { value: 'Classical', label: 'Classical' },
    { value: 'Jazz', label: 'Jazz' },
    { value: 'Afrobeats', label: 'Afrobeats' },
    { value: 'K-pop', label: 'K-pop' },
    { value: 'R&B', label: 'R&B' },
    { value: 'Folk', label: 'Folk' },
] as const;

export interface GlobeDiscoveryFilters {
    category: string;
    isTrendingMode: boolean;
    region: string;
    country: string;
    genre: string;
    search: string;
}

export const buildGlobeQueries = (filters: GlobeDiscoveryFilters): string[] => {
    const search = filters.search.trim();
    const selectedRegion = GLOBE_REGIONS.find(item => item.value === filters.region);
    const context = [
        search || (!filters.region && !filters.country && !filters.genre
            ? (filters.isTrendingMode ? filters.category : filters.category)
            : ''),
        filters.country,
        selectedRegion?.query || '',
        filters.genre,
    ].filter(Boolean).join(' ').trim();

    const base = context || 'global music';
    return search
        ? [base, `${base} songs`, `${base} music`]
        : [`${base} Top Hits`, `${base} Trending`, `${base} New Songs`];
};

export const mergeGlobeSongs = (current: Song[], incoming: Song[], limit = 220): Song[] => {
    const byId = new Map<string, Song>();
    [...current, ...incoming].forEach(song => {
        if (song?.id && !byId.has(song.id)) byId.set(song.id, song);
    });
    return Array.from(byId.values()).slice(0, limit);
};

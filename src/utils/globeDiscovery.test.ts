import { describe, expect, it } from 'vitest';
import { buildGlobeQueries, mergeGlobeSongs } from './globeDiscovery';
import type { Song } from '../types/music';

const song = (id: string) => ({ id, name: id } as Song);

describe('Globe discovery helpers', () => {
    it('builds three focused trending queries for the selected language', () => {
        expect(buildGlobeQueries({
            category: 'Telugu', isTrendingMode: true, region: '', country: '', genre: '', search: '',
        })).toEqual(['Telugu Top Hits', 'Telugu Trending', 'Telugu New Songs']);
    });

    it('combines country, region and genre filters without losing the search term', () => {
        expect(buildGlobeQueries({
            category: 'Telugu', isTrendingMode: false, region: 'Africa', country: 'Nigeria',
            genre: 'Afrobeats', search: 'Burna Boy',
        })).toEqual([
            'Burna Boy Nigeria African Afrobeats',
            'Burna Boy Nigeria African Afrobeats songs',
            'Burna Boy Nigeria African Afrobeats music',
        ]);
    });

    it('uses regional discovery filters when no free-text search is entered', () => {
        expect(buildGlobeQueries({
            category: 'Hindi', isTrendingMode: true, region: 'East Asia', country: 'Japan',
            genre: 'Rock', search: '',
        })).toEqual([
            'Japan East Asian Rock Top Hits',
            'Japan East Asian Rock Trending',
            'Japan East Asian Rock New Songs',
        ]);
    });

    it('deduplicates songs by ID and enforces the marker limit', () => {
        const merged = mergeGlobeSongs([song('a'), song('b')], [song('b'), song('c')]);
        expect(merged.map(item => item.id)).toEqual(['a', 'b', 'c']);
        expect(mergeGlobeSongs([], Array.from({ length: 5 }, (_, index) => song(String(index))), 3))
            .toHaveLength(3);
    });

    it('ignores malformed songs without IDs', () => {
        expect(mergeGlobeSongs([song('a')], [{ name: 'missing-id' } as Song])).toEqual([song('a')]);
    });
});

import { describe, expect, it } from 'vitest';
import { compareLibraryText } from './librarySort';

describe('compareLibraryText', () => {
    it('sorts artist names alphabetically without case sensitivity', () => {
        expect(['zoe', 'Adele', 'beyonce'].sort(compareLibraryText)).toEqual(['Adele', 'beyonce', 'zoe']);
    });

    it('treats missing artist metadata as an empty string', () => {
        expect(compareLibraryText(undefined, 'Adele')).toBeLessThan(0);
        expect(compareLibraryText(null, undefined)).toBe(0);
        expect(compareLibraryText('Adele', undefined)).toBeGreaterThan(0);
    });

    it('normalizes non-string metadata defensively', () => {
        expect(compareLibraryText(12, '2')).toBeGreaterThan(0);
    });
});

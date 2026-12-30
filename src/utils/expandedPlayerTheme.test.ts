import { describe, expect, it } from 'vitest';
import { isExpandedPlayerLightTheme } from './expandedPlayerTheme';

describe('isExpandedPlayerLightTheme', () => {
    it('uses the light surface when the app theme is light', () => {
        expect(isExpandedPlayerLightTheme({ darkMode: false, isOled: false })).toBe(true);
    });

    it('keeps the dark surface when dark mode is enabled', () => {
        expect(isExpandedPlayerLightTheme({ darkMode: true, isOled: false })).toBe(false);
    });

    it('keeps OLED mode dark even when darkMode is inconsistent', () => {
        expect(isExpandedPlayerLightTheme({ darkMode: false, isOled: true })).toBe(false);
    });
});

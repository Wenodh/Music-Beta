export interface ExpandedPlayerTheme {
    darkMode: boolean;
    isOled: boolean;
}

/**
 * Light mode is opt-in through the app theme. OLED always takes precedence
 * and remains dark, even if persisted theme values are inconsistent.
 */
export const isExpandedPlayerLightTheme = (theme: ExpandedPlayerTheme): boolean =>
    !theme.darkMode && !theme.isOled;

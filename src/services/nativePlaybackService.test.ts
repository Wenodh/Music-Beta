import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getPlatform, isPluginAvailable } = vi.hoisted(() => ({
    getPlatform: vi.fn(),
    isPluginAvailable: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
    Capacitor: { getPlatform, isPluginAvailable },
    registerPlugin: () => ({}),
}));

import { nativePlaybackService } from './nativePlaybackService';

describe('nativePlaybackService availability', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getPlatform.mockReturnValue('web');
        isPluginAvailable.mockReturnValue(false);
    });

    it('enables Media3 only on Android when the native plugin is registered', () => {
        getPlatform.mockReturnValue('android');
        isPluginAvailable.mockReturnValue(true);
        expect(nativePlaybackService.isAvailable).toBe(true);
    });

    it('keeps browser playback on the web backend', () => {
        getPlatform.mockReturnValue('web');
        isPluginAvailable.mockReturnValue(true);
        expect(nativePlaybackService.isAvailable).toBe(false);
    });

    it('falls back safely when the Android bridge is unavailable', () => {
        getPlatform.mockReturnValue('android');
        isPluginAvailable.mockReturnValue(false);
        expect(nativePlaybackService.isAvailable).toBe(false);
    });
});

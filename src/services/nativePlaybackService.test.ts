import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getPlatform, isPluginAvailable, addListener } = vi.hoisted(() => ({
    getPlatform: vi.fn(),
    isPluginAvailable: vi.fn(),
    addListener: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
    Capacitor: { getPlatform, isPluginAvailable },
    registerPlugin: () => ({ addListener }),
}));

import { nativePlaybackService, isCurrentNativeTrackEvent } from './nativePlaybackService';

describe('nativePlaybackService availability', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getPlatform.mockReturnValue('web');
        isPluginAvailable.mockReturnValue(false);
        addListener.mockReset();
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


describe('nativePlaybackService notification controls', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getPlatform.mockReturnValue('android');
        isPluginAvailable.mockReturnValue(true);
    });

    it('subscribes to Android notification next-track requests', async () => {
        const handle = { remove: vi.fn() };
        addListener.mockResolvedValue(handle);

        const listener = vi.fn();
        const result = await nativePlaybackService.addNextTrackListener(listener);

        expect(addListener).toHaveBeenCalledWith('nextTrackRequested', listener);
        expect(result).toBe(handle);
    });

    it('does not register notification listeners outside Android', async () => {
        getPlatform.mockReturnValue('web');
        const result = await nativePlaybackService.addNextTrackListener(vi.fn());
        expect(result).toBeNull();
        expect(addListener).not.toHaveBeenCalled();
    });
});


describe('native playback event identity', () => {
    it('accepts events only for the currently selected track', () => {
        expect(isCurrentNativeTrackEvent('song-1', 'song-1')).toBe(true);
        expect(isCurrentNativeTrackEvent('song-1', 'song-2')).toBe(false);
    });

    it('rejects events without a valid media identity', () => {
        expect(isCurrentNativeTrackEvent('', 'song-1')).toBe(false);
        expect(isCurrentNativeTrackEvent(undefined, 'song-1')).toBe(false);
        expect(isCurrentNativeTrackEvent('song-1', null)).toBe(false);
    });
});

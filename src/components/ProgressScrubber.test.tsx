// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import ProgressScrubber from './ProgressScrubber';
import { publishPlaybackPosition } from '../services/playbackPositionStore';

describe('ProgressScrubber', () => {
    let container: HTMLDivElement;
    let root: Root;
    let rafCallbacks: FrameRequestCallback[];
    let nextFrameId: number;

    beforeEach(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
        rafCallbacks = [];
        nextFrameId = 0;

        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        Object.defineProperty(window, 'requestAnimationFrame', {
            configurable: true,
            value: vi.fn((callback: FrameRequestCallback) => {
                rafCallbacks.push(callback);
                nextFrameId += 1;
                return nextFrameId;
            }),
        });
        Object.defineProperty(window, 'cancelAnimationFrame', {
            configurable: true,
            value: vi.fn(),
        });
        vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);

        publishPlaybackPosition({
            songId: 'track-a',
            position: 30,
            duration: 100,
            playbackRate: 1,
        }, true);
    });

    afterEach(() => {
        act(() => root.unmount());
        vi.restoreAllMocks();
        container.remove();
    });

    const renderScrubber = (isPlaying: boolean, songId = 'track-a') => {
        act(() => {
            root.render(
                <ProgressScrubber
                    onChange={vi.fn()}
                    trackColor="#222"
                    accentColor="#f00"
                    isPlaying={isPlaying}
                    songId={songId}
                />,
            );
        });
        const input = container.querySelector('input[type="range"]');
        if (!input) throw new Error('Playback scrubber was not rendered');
        return input;
    };

    it('renders the authoritative position without scheduling animation while paused', () => {
        const input = renderScrubber(false);

        expect(Number(input.value)).toBe(30);
        expect(window.requestAnimationFrame).not.toHaveBeenCalled();
    });

    it('interpolates between snapshots but never extrapolates beyond the configured cap', () => {
        const input = renderScrubber(true);
        expect(rafCallbacks).toHaveLength(1);

        act(() => {
            rafCallbacks[0](performance.now() + 5000);
        });

        expect(Number(input.value)).toBeCloseTo(30.65, 1);
        expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);
    });

    it('does not display another track position when the song changes', () => {
        const input = renderScrubber(false);

        act(() => {
            publishPlaybackPosition({
                songId: 'track-b',
                position: 70,
                duration: 100,
                playbackRate: 1,
            }, true);
        });

        expect(Number(input.value)).toBe(0);
    });
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import VolumeSlider from './VolumeSlider';

describe('VolumeSlider', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    const renderSlider = (onPreview = vi.fn(), onCommit = vi.fn(), value = 0.75) => {
        act(() => {
            root.render(
                <VolumeSlider
                    value={value}
                    isMuted={false}
                    orientation="vertical"
                    onPreview={onPreview}
                    onCommit={onCommit}
                />,
            );
        });
        const input = container.querySelector('input[type="range"]');
        if (!input) throw new Error('Volume range input was not rendered');
        return { input, onPreview, onCommit };
    };

    const changeValue = (input: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    };

    it('previews continuously but commits only once when the interaction ends', () => {
        const { input, onPreview, onCommit } = renderSlider();

        act(() => {
            input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            changeValue(input, '1.5');
            changeValue(input, '1.75');
            input.dispatchEvent(new Event('pointerup', { bubbles: true }));
        });

        expect(onPreview).toHaveBeenNthCalledWith(1, 1.5);
        expect(onPreview).toHaveBeenNthCalledWith(2, 1.75);
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(onCommit).toHaveBeenCalledWith(1.75);
    });

    it('restores the committed value when a pointer interaction is cancelled', () => {
        const { input, onPreview, onCommit } = renderSlider();

        act(() => {
            input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            changeValue(input, '1.6');
            input.dispatchEvent(new Event('pointercancel', { bubbles: true }));
        });

        expect(onPreview).toHaveBeenLastCalledWith(0.75);
        expect(input.value).toBe('0.75');
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('keeps an active drag when mute state changes and uses the latest cleanup callback', () => {
        const firstPreview = vi.fn();
        const latestPreview = vi.fn();
        const { input } = renderSlider(firstPreview);

        act(() => {
            input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            changeValue(input, '1.8');
        });

        act(() => {
            root.render(
                <VolumeSlider
                    value={0.75}
                    isMuted
                    orientation="vertical"
                    onPreview={latestPreview}
                    onCommit={vi.fn()}
                />,
            );
        });

        // A prop update must not be mistaken for an unmount/cancel.
        expect(firstPreview).toHaveBeenCalledTimes(1);
        expect(latestPreview).not.toHaveBeenCalled();

        act(() => root.unmount());
        expect(latestPreview).toHaveBeenLastCalledWith(0.75);
    });

    it('restores the committed output if the slider unmounts mid-interaction', () => {
        const { input, onPreview } = renderSlider();

        act(() => {
            input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            changeValue(input, '1.8');
        });
        act(() => root.render(null));

        expect(onPreview).toHaveBeenLastCalledWith(0.75);
    });
});

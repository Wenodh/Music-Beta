import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');

const getToken = (name: string, selector: string): string => {
    const section = css.split(selector)[1]?.split('}')[0] || '';
    const match = section.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
    if (!match) throw new Error(`Missing ${name} token in ${selector}`);
    return match[1];
};

const luminance = (hex: string): number => {
    const channels = hex.slice(1).match(/.{2}/g)!.map(channel => parseInt(channel, 16) / 255);
    const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};

const contrastRatio = (foreground: string, background: string): number => {
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
};

describe('Home theme contrast contract', () => {
    it('defines scoped Home foreground tokens and normalizes legacy muted utilities', () => {
        expect(css).toContain('.home-content {');
        expect(css).toContain('html:not(.dark) .home-content');
        expect(css).toContain('.text-gray-500');
        expect(css).toContain('.text-slate-500');
        expect(css).toContain('not(button *)');
    });

    it('keeps primary, secondary and muted light-mode text at WCAG AA contrast', () => {
        const background = '#f8fafc';
        for (const token of ['home-text-primary', 'home-text-secondary', 'home-text-muted']) {
            expect(contrastRatio(getToken(token, ':root {'), background)).toBeGreaterThanOrEqual(4.5);
        }
    });
});

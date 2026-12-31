import { describe, expect, it } from 'vitest';
import { redactDiagnosticText, sanitizeDiagnosticValue } from './diagnosticSanitizer';

describe('diagnosticSanitizer', () => {
    it('redacts credential-like object keys recursively', () => {
        expect(sanitizeDiagnosticValue({
            authorization: 'Bearer secret-token',
            nested: { refresh_token: 'refresh-secret', safe: 'visible' },
        })).toEqual({
            authorization: '[REDACTED]',
            nested: { refresh_token: '[REDACTED]', safe: 'visible' },
        });
    });

    it('redacts bearer tokens and sensitive URL query parameters', () => {
        const result = redactDiagnosticText('https://example.test/path?access_token=abc&tab=music Bearer token');
        expect(result).toContain('access_token=[REDACTED]');
        expect(result).toContain('tab=music');
        expect(result).toContain('Bearer [REDACTED]');
    });

    it('bounds arrays and circular references', () => {
        const circular: Record<string, unknown> = {};
        circular.self = circular;
        expect(sanitizeDiagnosticValue(circular)).toEqual({ self: '[Circular]' });
        expect(sanitizeDiagnosticValue(Array.from({ length: 30 }, (_, i) => i))).toHaveLength(20);
    });

    it('redacts personal identifiers', () => {
        expect(sanitizeDiagnosticValue({ email: 'person@example.com', userId: 'user-123' })).toEqual({
            email: '[REDACTED]',
            userId: '[REDACTED]',
        });
    });
});

/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MusicApiService, TERTIARY_API_BASE } from './musicApiService';
import axios from 'axios';

vi.mock('axios');

describe('MusicApiService Fallback & Caching', () => {
    let service: MusicApiService;

    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        service = new MusicApiService();
    });

    it('should return primary data when primary provider succeeds', async () => {
        (axios.get as any).mockResolvedValueOnce({
            data: { status: 'SUCCESS', data: [{ id: '1', title: 'Song A' }] },
        });

        const result = await service.fetchWithFallback('/api/search/songs?query=test');
        expect(result.provider).toBe('primary');
        expect(result.data.data[0].title).toBe('Song A');
        expect(result.isCached).toBe(false);
    });

    it('should fallback to secondary provider when primary fails', async () => {
        (axios.get as any)
            .mockRejectedValueOnce(new Error('Primary network error'))
            .mockRejectedValueOnce(new Error('Primary network error'))
            .mockResolvedValueOnce({
                data: { status: 'SUCCESS', data: [{ id: '2', title: 'Fallback Song' }] },
            });

        const result = await service.fetchWithFallback('/api/search/songs?query=fallback');
        expect(result.provider).toBe('secondary');
        expect(result.data.data[0].title).toBe('Fallback Song');
    });

    it('should fall back to the tertiary provider when primary and secondary return malformed payloads', async () => {
        (axios.get as any)
            .mockResolvedValueOnce({ data: { status: 'SUCCESS', unexpected: true } })
            .mockResolvedValueOnce({ data: { success: true, data: { unexpected: true } } })
            .mockResolvedValueOnce({
                data: { success: true, data: { results: [{ id: 'tertiary-1', name: 'Tertiary Song' }] } },
            });

        const result = await service.fetchWithFallback('/api/search/songs?query=tertiary');

        expect(axios.get).toHaveBeenCalledTimes(3);
        expect(String((axios.get as any).mock.calls[0][0])).toContain('jiosaavn-api-cyan-theta');
        expect(String((axios.get as any).mock.calls[1][0])).toContain('elitejiosaavn-api');
        expect(String((axios.get as any).mock.calls[2][0])).toBe(`${TERTIARY_API_BASE}/api/search/songs?query=tertiary`);
        expect(result.provider).toBe('tertiary');
        expect(result.data.data.results[0].name).toBe('Tertiary Song');
    });

    it('should log safe structural diagnostics for malformed provider payloads without logging search terms', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            (axios.get as any)
                .mockResolvedValueOnce({
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                    data: { status: 'SUCCESS', message: 'do not log this value', data: { unexpected: true, requestId: 'abc-123' } },
                })
                .mockResolvedValueOnce({
                    status: 200,
                    headers: { 'content-type': 'text/html' },
                    data: '<html>provider maintenance</html>',
                })
                .mockResolvedValueOnce({
                    data: { status: 'SUCCESS', data: [{ id: 'ok', title: 'Recovered' }] },
                });

            const result = await service.fetchWithFallback('/api/search/songs?query=private-search-term');

            expect(result.provider).toBe('tertiary');
            const diagnostic = warn.mock.calls[0][1] as Record<string, unknown>;
            expect(diagnostic).toMatchObject({
                provider: 'primary',
                endpoint: '/api/search/songs',
                httpStatus: 200,
                contentType: 'application/json',
                bodyType: 'object',
                topLevelKeys: ['status', 'message', 'data'],
                dataType: 'object',
                dataKeys: ['unexpected', 'requestId'],
                nextProvider: 'secondary',
                attempt: 1,
            });
            const logs = JSON.stringify(warn.mock.calls);
            expect(logs).not.toContain('private-search-term');
            expect(logs).not.toContain('do not log this value');
            expect(logs).not.toContain('abc-123');
        } finally {
            warn.mockRestore();
        }
    });

    it('should immediately fall back when the primary provider returns a malformed payload', async () => {
        (axios.get as any)
            .mockResolvedValueOnce({ data: { status: 'SUCCESS', unexpected: { value: true } } })
            .mockResolvedValueOnce({
                data: { status: 'SUCCESS', data: [{ id: 'secondary-1', title: 'Secondary Song' }] },
            });

        const result = await service.fetchWithFallback('/api/search/songs?query=invalid-primary');

        expect(axios.get).toHaveBeenCalledTimes(2);
        expect(String((axios.get as any).mock.calls[0][0])).toContain('jiosaavn-api-cyan-theta');
        expect(String((axios.get as any).mock.calls[1][0])).toContain('elitejiosaavn-api');
        expect(result.provider).toBe('secondary');
        expect(result.data.data[0].title).toBe('Secondary Song');
    });

    it('should not trip network circuit breakers for malformed provider payloads', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            for (let index = 0; index < 3; index += 1) {
                (axios.get as any)
                    .mockResolvedValueOnce({ data: { status: 'SUCCESS', unexpected: true } })
                    .mockResolvedValueOnce({ data: { status: 'SUCCESS', unexpected: true } })
                    .mockResolvedValueOnce({ data: { success: true, data: { unexpected: true } } });

                await expect(service.fetchWithFallback(`/api/search/songs?query=invalid-${index}`))
                    .rejects.toThrow('Malformed payload from tertiary');
            }

            expect(axios.get).toHaveBeenCalledTimes(9);
            expect(warn).toHaveBeenCalledTimes(9);
            expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('Circuit breaker tripped'));
            expect(service.getCacheStats().metrics.invalidProviderResponses).toBe(9);
            expect(service.getCacheStats().metrics.providerFailures).toBe(0);
        } finally {
            warn.mockRestore();
        }
    });

    it('should fallback to cached data when both providers fail', async () => {
        (axios.get as any).mockResolvedValueOnce({
            data: { status: 'SUCCESS', data: [{ id: '3', title: 'Cached Song' }] },
        });
        await service.fetchWithFallback('/api/search/songs?query=cache_test');

        (axios.get as any).mockRejectedValue(new Error('All APIs down'));

        const cachedResult = await service.fetchWithFallback('/api/search/songs?query=cache_test');
        expect(cachedResult.provider).toBe('cache');
        expect(cachedResult.isCached).toBe(true);
        expect(cachedResult.data.data[0].title).toBe('Cached Song');
    });
});

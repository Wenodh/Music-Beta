import axios, { AxiosRequestConfig } from 'axios';
import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { getConfiguredCacheTtl } from '../features/home/homePreferences';

export const PRIMARY_API_BASE = 'https://jiosaavn-api-cyan-theta.vercel.app';
export const SECONDARY_API_BASE = 'https://elitejiosaavn-api.vercel.app';

interface CacheEntry<T> {
    key: string;
    data: T;
    timestamp: number;
    lastAccessedAt?: number;
}

interface InFlightEntry<T = any> {
    promise: Promise<ApiResponse<T>>;
    controller: AbortController;
    consumers: number;
}

interface MusicCacheDBSchema extends DBSchema {
    feed_cache: {
        key: string;
        value: CacheEntry<any>;
        indexes: { 'by-timestamp': number };
    };
}

const DB_NAME = 'vibeon_music_cache_db';
const DB_VERSION = 1;
const MAX_CACHE_ENTRIES = 200;
let dbPromise: Promise<IDBPDatabase<MusicCacheDBSchema>> | null = null;

const getCacheDB = () => {
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return null;
    if (!dbPromise) {
        dbPromise = openDB<MusicCacheDBSchema>(DB_NAME, DB_VERSION, {
            upgrade(db) {
                if (!db.objectStoreNames.contains('feed_cache')) {
                    const store = db.createObjectStore('feed_cache', { keyPath: 'key' });
                    store.createIndex('by-timestamp', 'timestamp');
                }
            },
        }).catch((error) => {
            dbPromise = null;
            throw error;
        });
    }
    return dbPromise;
};

export interface ApiResponse<T = any> {
    data: T;
    isCached: boolean;
    isStale?: boolean;
    provider: string;
    refreshPromise?: Promise<ApiResponse<T>>;
}

export interface FetchOptions {
    staleWhileRevalidate?: boolean;
    /** Internal recursion guard used by the background refresh. */
    forceRefresh?: boolean;
}

interface ProviderPayloadDiagnostics {
    provider: string;
    endpoint: string;
    httpStatus?: number;
    contentType?: string;
    bodyType: string;
    topLevelKeys: string[];
    dataType?: string;
    dataKeys?: string[];
    collectionLengths?: Record<string, number>;
    approximateBytes?: number;
}

/** Return structural metadata only; never include payload values or search terms in diagnostics. */
const describeProviderPayload = (payload: any, response: any, provider: string, endpoint: string): ProviderPayloadDiagnostics => {
    const isObject = payload !== null && typeof payload === 'object' && !Array.isArray(payload);
    const nested = isObject && payload.data && typeof payload.data === 'object' ? payload.data : undefined;
    const collections: Record<string, number> = {};
    const inspectCollections = (value: any) => {
        if (!value || typeof value !== 'object') return;
        for (const key of ['results', 'songs', 'albums', 'playlists', 'artists', 'items', 'list']) {
            if (Array.isArray(value[key])) collections[key] = value[key].length;
        }
    };
    inspectCollections(payload);
    inspectCollections(nested);
    let approximateBytes: number | undefined;
    try { approximateBytes = JSON.stringify(payload)?.length; } catch { /* Ignore non-serializable payloads. */ }
    const contentType = response?.headers?.['content-type'] ?? response?.headers?.get?.('content-type');
    return {
        provider,
        endpoint: endpoint.split('?')[0],
        httpStatus: typeof response?.status === 'number' ? response.status : undefined,
        contentType: typeof contentType === 'string' ? contentType.slice(0, 100) : undefined,
        bodyType: Array.isArray(payload) ? 'array' : payload === null ? 'null' : typeof payload,
        topLevelKeys: isObject ? Object.keys(payload).slice(0, 20) : [],
        dataType: payload?.data === null ? 'null' : Array.isArray(payload?.data) ? 'array' : typeof payload?.data,
        dataKeys: nested && !Array.isArray(nested) ? Object.keys(nested).slice(0, 20) : undefined,
        collectionLengths: Object.keys(collections).length ? collections : undefined,
        approximateBytes,
    };
};

/** A provider returned HTTP success but its body did not match a supported music API shape. */
class InvalidProviderPayloadError extends Error {
    public readonly diagnostics: ProviderPayloadDiagnostics;
    constructor(diagnostics: ProviderPayloadDiagnostics) {
        const summary = [
            `provider=${diagnostics.provider}`,
            `status=${diagnostics.httpStatus ?? 'unknown'}`,
            `bodyType=${diagnostics.bodyType}`,
            `topKeys=${diagnostics.topLevelKeys.join(',') || 'none'}`,
            `dataType=${diagnostics.dataType ?? 'none'}`,
            `dataKeys=${diagnostics.dataKeys?.join(',') || 'none'}`,
            `collections=${JSON.stringify(diagnostics.collectionLengths ?? {})}`,
            `bytes~=${diagnostics.approximateBytes ?? 'unknown'}`,
        ].join('; ');
        super(`Malformed payload from ${diagnostics.provider} (${summary})`);
        this.name = 'InvalidProviderPayloadError';
        this.diagnostics = diagnostics;
    }
}

const createCanceledError = () => {
    const error = new Error('canceled');
    error.name = 'CanceledError';
    return error;
};

const isCanceled = (error: any) =>
    axios.isCancel(error) || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED';

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(createCanceledError());
    const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
    }, ms);
    const onAbort = () => {
        clearTimeout(timer);
        reject(createCanceledError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
});

export class MusicApiService {
    private memoryCache = new Map<string, CacheEntry<any>>();
    private inFlightRequests = new Map<string, InFlightEntry>();
    private lastAccessWriteAt = new Map<string, number>();
    private snapshotWriteTimer: ReturnType<typeof setTimeout> | null = null;
    private providerFailureCount: Record<string, number> = { primary: 0, secondary: 0 };
    private providerCooldownUntil: Record<string, number> = { primary: 0, secondary: 0 };
    private storageReady: Promise<void>;
    private metrics = {
        logicalRequests: 0,
        backgroundRefreshes: 0,
        httpAttempts: 0,
        cacheHits: 0,
        cacheMisses: 0,
        deduplicatedRequests: 0,
        retries: 0,
        providerFallbacks: 0,
        providerFailures: 0,
        invalidProviderResponses: 0,
        staleFallbacks: 0,
        cancellations: 0,
    };

    private readonly COOLDOWN_MS = 60000;
    private readonly MAX_CONSECUTIVE_FAILURES = 3;

    constructor() {
        this.storageReady = this.loadFromStorage();
    }

    private async loadFromStorage() {
        try {
            if (typeof window !== 'undefined' && window.localStorage) {
                const raw = localStorage.getItem('vibeon_music_cache');
                if (raw) {
                    const parsed = JSON.parse(raw);
                    Object.entries(parsed).forEach(([key, val]) => {
                        if (val && typeof (val as CacheEntry<any>).timestamp === 'number') {
                            this.memoryCache.set(key, val as CacheEntry<any>);
                        }
                    });
                }
            }
        } catch { /* Storage is optional. */ }

        try {
            const db = await getCacheDB();
            if (!db) return;
            const entries = await db.getAll('feed_cache');
            entries.forEach((entry) => {
                if (entry?.key && entry.data !== undefined) {
                    const existing = this.memoryCache.get(entry.key);
                    if (!existing || entry.timestamp > existing.timestamp) this.memoryCache.set(entry.key, entry);
                    this.lastAccessWriteAt.set(entry.key, entry.lastAccessedAt ?? entry.timestamp);
                }
            });
        } catch { /* IndexedDB may be unavailable in private browsing. */ }
    }

    private getTtl(key: string) {
        return getConfiguredCacheTtl(key);
    }

    private scheduleMemorySnapshot() {
        if (this.snapshotWriteTimer) clearTimeout(this.snapshotWriteTimer);
        this.snapshotWriteTimer = setTimeout(() => {
            this.snapshotWriteTimer = null;
            this.persistMemorySnapshot();
        }, 300);
    }

    private persistMemorySnapshot() {
        try {
            if (typeof window !== 'undefined' && window.localStorage) {
                const snapshot: Record<string, CacheEntry<any>> = {};
                [...this.memoryCache.entries()].forEach(([cacheKey, value]) => { snapshot[cacheKey] = value; });
                localStorage.setItem('vibeon_music_cache', JSON.stringify(snapshot));
            }
        } catch { /* Ignore quota/security errors. */ }
    }

    private async persistEntry<T>(key: string, data: T) {
        const now = Date.now();
        const entry: CacheEntry<T> = { key, data, timestamp: now, lastAccessedAt: now };
        this.memoryCache.set(key, entry);
        this.lastAccessWriteAt.set(key, now);

        // Keep memory/storage bounded; evict oldest entries first.
        if (this.memoryCache.size > MAX_CACHE_ENTRIES) {
            const oldest = [...this.memoryCache.values()]
                .sort((a, b) => (a.lastAccessedAt ?? a.timestamp) - (b.lastAccessedAt ?? b.timestamp))
                .slice(0, this.memoryCache.size - MAX_CACHE_ENTRIES);
            oldest.forEach((item) => {
                this.memoryCache.delete(item.key);
                this.lastAccessWriteAt.delete(item.key);
            });
        }

        try {
            const db = await getCacheDB();
            if (db) {
                await db.put('feed_cache', entry);
                const count = await db.count('feed_cache');
                if (count > MAX_CACHE_ENTRIES) {
                    const all = await db.getAll('feed_cache');
                    const oldest = all
                        .sort((a, b) => (a.lastAccessedAt ?? a.timestamp) - (b.lastAccessedAt ?? b.timestamp))
                        .slice(0, count - MAX_CACHE_ENTRIES);
                    const transaction = db.transaction('feed_cache', 'readwrite');
                    await Promise.all(oldest.map((item) => transaction.store.delete(item.key)));
                    await transaction.done;
                }
            } else {
                this.scheduleMemorySnapshot();
            }
        } catch {
            this.scheduleMemorySnapshot();
        }
    }

    private isProviderCoolingDown(name: string) {
        return this.providerCooldownUntil[name] > Date.now();
    }

    private recordProviderSuccess(name: string) {
        this.providerFailureCount[name] = 0;
        this.providerCooldownUntil[name] = 0;
    }

    private getRetryAfterMs(error: any): number | null {
        const headers = error?.response?.headers;
        const value = headers?.['retry-after'] ?? headers?.get?.('retry-after');
        if (value === undefined || value === null || value === '') return null;

        const seconds = Number(value);
        if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);

        const timestamp = Date.parse(String(value));
        return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : null;
    }

    private recordProviderFailure(name: string, error: any) {
        if (isCanceled(error)) return;
        // A normal 4xx indicates a request/client issue, not provider instability.
        const status = error?.response?.status;
        if (status && status < 500 && status !== 429) return;
        if (status === 429) {
            const retryAfterMs = this.getRetryAfterMs(error);
            if (retryAfterMs !== null) {
                this.providerCooldownUntil[name] = Math.max(
                    this.providerCooldownUntil[name] || 0,
                    Date.now() + retryAfterMs
                );
            }
        }

        this.metrics.providerFailures += 1;
        this.providerFailureCount[name] = (this.providerFailureCount[name] || 0) + 1;
        if (this.providerFailureCount[name] >= this.MAX_CONSECUTIVE_FAILURES && !this.isProviderCoolingDown(name)) {
            this.providerCooldownUntil[name] = Date.now() + this.COOLDOWN_MS;
            console.warn(
                `[MusicApiService] Circuit breaker tripped for ${name} after ${this.providerFailureCount[name]} failed requests. Status=${status || 'network/timeout'}; cooldown=${this.COOLDOWN_MS}ms.`
            );
        }
    }

    public isValidMusicPayload(payload: any): boolean {
        if (!payload || typeof payload !== 'object') return false;
        if (Array.isArray(payload)) return true;
        const status = typeof payload.status === 'string' ? payload.status.toUpperCase() : '';
        if (['FAILED', 'ERROR'].includes(status) || payload.error) return false;
        if (typeof payload.message === 'string' && /rate limit|blocked|denied|failed|not found/i.test(payload.message)) return false;

        // Providers have returned both {data:{results}} and {data:{data:{results}}}.
        // Unwrap only known data envelopes; do not accept arbitrary non-empty objects.
        let target: any = payload;
        for (let depth = 0; depth < 3; depth += 1) {
            if (Array.isArray(target)) return true;
            if (!target || typeof target !== 'object') return false;
            const hasKnownCollection = ['results', 'songs', 'albums', 'playlists', 'artists', 'items', 'list', 'topQuery']
                .some((key) => {
                    const collection = target[key];
                    // Global search groups each category under { results: [...] }.
                    return Array.isArray(collection)
                        || (!!collection && typeof collection === 'object' && Array.isArray(collection.results));
                });
            if (hasKnownCollection) return true;
            const hasKnownEntity = ['id', 'name', 'title', 'url', 'image', 'downloadUrl', 'song', 'album', 'playlist', 'artist']
                .some((key) => target[key] !== undefined && target[key] !== null);
            if (hasKnownEntity) return true;
            if (target.data && typeof target.data === 'object') {
                target = target.data;
                continue;
            }
            return false;
        }
        return false;
    }

    public normalizeResponse(payload: any): any {
        if (!this.isValidMusicPayload(payload)) return null;
        if (payload.data !== undefined) return payload;
        if (payload.results !== undefined) return { data: { results: payload.results } };
        if (Array.isArray(payload)) return { data: { results: payload } };
        return { data: payload };
    }

    private async waitForShared<T>(entry: InFlightEntry<T>, signal?: AbortSignal): Promise<ApiResponse<T>> {
        if (signal?.aborted) throw createCanceledError();
        entry.consumers += 1;
        let released = false;
        const release = () => {
            if (released) return;
            released = true;
            entry.consumers = Math.max(0, entry.consumers - 1);
            if (entry.consumers === 0 && entry.controller.signal.aborted === false) {
                // Cancel upstream work only when every waiting caller has left.
                entry.controller.abort();
            }
        };

        if (!signal) {
            try { return await entry.promise; }
            finally { release(); }
        }

        return new Promise<ApiResponse<T>>((resolve, reject) => {
            const onAbort = () => {
                if (released) return;
                this.metrics.cancellations += 1;
                release();
                reject(createCanceledError());
            };
            signal.addEventListener('abort', onAbort, { once: true });
            if (signal.aborted) {
                onAbort();
                return;
            }
            entry.promise.then(
                (result) => {
                    signal.removeEventListener('abort', onAbort);
                    if (signal.aborted) return onAbort();
                    release();
                    resolve(result);
                },
                (error) => {
                    signal.removeEventListener('abort', onAbort);
                    release();
                    reject(error);
                }
            );
        });
    }

    public async fetchWithFallback<T = any>(
        pathAndQuery: string,
        config: AxiosRequestConfig = {},
        cacheKey?: string,
        options: FetchOptions = {}
    ): Promise<ApiResponse<T>> {
        const key = cacheKey || pathAndQuery;
        const callerSignal = config.signal as AbortSignal | undefined;
        if (options.forceRefresh) this.metrics.backgroundRefreshes += 1;
        else this.metrics.logicalRequests += 1;
        await this.storageReady;
        const cached = this.memoryCache.get(key);

        if (callerSignal?.aborted) {
            this.metrics.cancellations += 1;
            throw createCanceledError();
        }

        if (cached && Date.now() - cached.timestamp < this.getTtl(key)) {
            this.metrics.cacheHits += 1;
            const now = Date.now();
            cached.lastAccessedAt = now;
            this.memoryCache.set(key, cached);
            const lastPersistedAccess = this.lastAccessWriteAt.get(key) ?? cached.timestamp;
            if (now - lastPersistedAccess >= 60_000) {
                this.lastAccessWriteAt.set(key, now);
                void getCacheDB()?.then(db => db.put('feed_cache', cached)).catch(() => undefined);
            }
            return { data: cached.data as T, isCached: true, isStale: false, provider: 'cache' };
        }
        if (!options.forceRefresh) this.metrics.cacheMisses += 1;

        const existing = this.inFlightRequests.get(key);
        if (cached && options.staleWhileRevalidate && !options.forceRefresh) {
            // Keep the UI responsive with stale data while a single shared refresh runs.
            if (existing && !existing.controller.signal.aborted) {
                this.metrics.deduplicatedRequests += 1;
            }
            const refreshPromise = existing && !existing.controller.signal.aborted
                // Register the stale-while-revalidate caller as a consumer so another
                // caller aborting cannot cancel the shared refresh out from under it.
                ? this.waitForShared<T>(existing)
                : this.fetchWithFallback<T>(pathAndQuery, { ...config, signal: undefined }, cacheKey, {
                    staleWhileRevalidate: true,
                    forceRefresh: true,
                });
            void refreshPromise.catch(() => undefined);
            return { data: cached.data as T, isCached: true, isStale: true, provider: 'cache', refreshPromise };
        }
        if (existing && !existing.controller.signal.aborted) {
            this.metrics.deduplicatedRequests += 1;
            return this.waitForShared<T>(existing, callerSignal);
        }
        // A canceled request can remain in the map until its promise settles.
        // Do not attach a new caller to an already-aborted request (notably in StrictMode).
        if (existing?.controller.signal.aborted) this.inFlightRequests.delete(key);

        const controller = new AbortController();
        const requestPromise = (async (): Promise<ApiResponse<T>> => {
            const providers = [
                { name: 'primary', base: PRIMARY_API_BASE },
                { name: 'secondary', base: SECONDARY_API_BASE },
            ];
            const availableProviders = providers.filter((provider) => !this.isProviderCoolingDown(provider.name));
            if (availableProviders.length === 0) {
                if (cached?.data) {
                    return { data: cached.data as T, isCached: true, isStale: true, provider: 'cache' };
                }
                const retryAt = Math.max(...providers.map((provider) => this.providerCooldownUntil[provider.name] || 0));
                throw new Error(`All music providers are temporarily unavailable. Retry after ${new Date(retryAt).toISOString()}.`);
            }

            let lastError: any = null;
            const cleanPath = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;

            for (const [providerIndex, provider] of availableProviders.entries()) {

                for (let attempt = 0; attempt < 2; attempt++) {
                    if (controller.signal.aborted) throw createCanceledError();
                    try {
                        this.metrics.httpAttempts += 1;
                        if (provider.name !== 'primary' && attempt === 0) this.metrics.providerFallbacks += 1;
                        const response = await axios.get(`${provider.base}${cleanPath}`, {
                            timeout: config.timeout || 7000,
                            headers: config.headers,
                            params: config.params,
                            signal: controller.signal,
                        });
                        const normalized = this.normalizeResponse(response.data);
                        if (!normalized) {
                            throw new InvalidProviderPayloadError(
                                describeProviderPayload(response.data, response, provider.name, cleanPath)
                            );
                        }
                        this.recordProviderSuccess(provider.name);
                        await this.persistEntry(key, normalized);
                        return { data: normalized as T, isCached: false, provider: provider.name };
                    } catch (error: any) {
                        if (isCanceled(error) || controller.signal.aborted) throw createCanceledError();
                        lastError = error;
                        // HTTP 2xx with an unsupported body is a provider contract/schema
                        // failure, not a transient network failure. Do not retry the same
                        // provider or count it against the network circuit breaker.
                        if (error instanceof InvalidProviderPayloadError) {
                            this.metrics.invalidProviderResponses += 1;
                            const nextProvider = availableProviders[providerIndex + 1];
                            const action = nextProvider
                                ? `trying ${nextProvider.name}`
                                : 'no providers remain';
                            console.warn('[MusicApiService] Provider payload rejected', {
                                ...error.diagnostics,
                                nextProvider: nextProvider?.name ?? null,
                                action,
                                attempt: attempt + 1,
                            });
                            break;
                        }
                        const status = error?.response?.status;
                        const retryAfterMs = status === 429 ? this.getRetryAfterMs(error) : null;
                        const retryable = !status || status === 429 || status >= 500 || error?.code === 'ECONNABORTED';
                        // Avoid holding a request open when a provider asks us to wait a long time.
                        const shouldRetry = retryable && !(status === 429 && retryAfterMs !== null && retryAfterMs > 10000);
                        if (attempt === 1 || !shouldRetry) this.recordProviderFailure(provider.name, error);
                        if (attempt === 0 && shouldRetry) {
                            this.metrics.retries += 1;
                            await wait(status === 429 && retryAfterMs !== null ? Math.max(250, retryAfterMs) : 250, controller.signal);
                        } else if (!shouldRetry) {
                            break;
                        }
                    }
                }
            }

            if (cached?.data) {
                this.metrics.staleFallbacks += 1;
                console.warn(`[MusicApiService] Providers unavailable for ${pathAndQuery}; serving stale cache.`);
                return { data: cached.data as T, isCached: true, isStale: true, provider: 'cache' };
            }
            throw lastError || new Error(`All music providers failed for ${pathAndQuery}`);
        })();

        const entry: InFlightEntry<T> = { promise: requestPromise, controller, consumers: 0 };
        this.inFlightRequests.set(key, entry);
        // Ensure only this request removes its own map entry.
        requestPromise.finally(() => {
            if (this.inFlightRequests.get(key) === entry) this.inFlightRequests.delete(key);
        }).catch(() => undefined);

        return this.waitForShared<T>(entry, callerSignal);
    }

    public getCacheStats(): { entries: number; approximateBytes: number; metrics: typeof this.metrics } {
        let approximateBytes = 0;
        for (const [key, entry] of this.memoryCache.entries()) {
            try { approximateBytes += key.length * 2 + JSON.stringify(entry.data).length * 2; }
            catch { /* Ignore non-serializable cache payloads in this estimate. */ }
        }
        return { entries: this.memoryCache.size, approximateBytes, metrics: { ...this.metrics } };
    }

    public getCachedData<T = any>(cacheKey: string): T | null {
        const cached = this.memoryCache.get(cacheKey);
        if (!cached) return null;
        const now = Date.now();
        cached.lastAccessedAt = now;
        this.memoryCache.set(cacheKey, cached);
        const lastPersistedAccess = this.lastAccessWriteAt.get(cacheKey) ?? cached.timestamp;
        if (now - lastPersistedAccess >= 60_000) {
            this.lastAccessWriteAt.set(cacheKey, now);
            void getCacheDB()?.then(db => db.put('feed_cache', cached)).catch(() => undefined);
        }
        return cached.data as T;
    }

    public async clearCache(): Promise<void> {
        await this.storageReady;
        this.memoryCache.clear();
        this.lastAccessWriteAt.clear();
        if (this.snapshotWriteTimer) {
            clearTimeout(this.snapshotWriteTimer);
            this.snapshotWriteTimer = null;
        }
        this.inFlightRequests.forEach((entry) => entry.controller.abort());
        this.inFlightRequests.clear();

        try {
            if (typeof window !== 'undefined' && window.localStorage) localStorage.removeItem('vibeon_music_cache');
            const db = await getCacheDB();
            if (db) await db.clear('feed_cache');
        } catch { /* Ignore cache cleanup errors. */ }
    }
}

export const musicApiService = new MusicApiService();

export type AppErrorCategory = 'cancelled' | 'network' | 'rate_limited' | 'server' | 'client' | 'unknown';

export interface NormalizedAppError {
    category: AppErrorCategory;
    message: string;
    retryable: boolean;
    status?: number;
    code?: string;
}

const redact = (value: string): string => value
    .replace(/Bearer\\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\b/g, '[REDACTED]')
    .replace(/([?&](?:token|access_token|api_key|apikey)=)[^&\\s]+/gi, '$1[REDACTED]');

export const normalizeAppError = (error: unknown): NormalizedAppError => {
    const value = error && typeof error === 'object' ? error as Record<string, unknown> : {};
    const response = value.response && typeof value.response === 'object'
        ? value.response as Record<string, unknown>
        : {};
    const status = typeof response.status === 'number' ? response.status : undefined;
    const code = typeof value.code === 'string' ? value.code : undefined;
    const name = typeof value.name === 'string' ? value.name : '';

    if (name === 'AbortError' || name === 'CanceledError' || code === 'ERR_CANCELED') {
        return { category: 'cancelled', message: 'Request cancelled', retryable: false, status, code };
    }
    if (status === 429) {
        return { category: 'rate_limited', message: 'The service is temporarily rate limited', retryable: true, status, code };
    }
    if (status !== undefined && status >= 500) {
        return { category: 'server', message: 'The service is temporarily unavailable', retryable: true, status, code };
    }
    if (status !== undefined && status >= 400) {
        return { category: 'client', message: 'The request could not be completed', retryable: false, status, code };
    }
    if (code === 'ERR_NETWORK' || name === 'NetworkError' || value.isAxiosError === true) {
        return { category: 'network', message: 'Check your internet connection and try again', retryable: true, status, code };
    }
    return { category: 'unknown', message: 'Something went wrong. Please try again', retryable: false, status, code };
};

/** Reports safe metadata only; raw request/response bodies and credentials are never logged. */
export const reportAppError = (error: unknown, context: string): NormalizedAppError => {
    const normalized = normalizeAppError(error);
    if (normalized.category !== 'cancelled') {
        console.error('[AppError]', {
            context: redact(context).slice(0, 80),
            category: normalized.category,
            status: normalized.status,
            code: normalized.code,
            retryable: normalized.retryable,
        });
    }
    return normalized;
};

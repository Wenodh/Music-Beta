export type NativeOAuthCallback =
    | { type: 'code'; code: string }
    | { type: 'session'; accessToken: string; refreshToken: string }
    | { type: 'error'; message: string }
    | null;

/**
 * Parse Supabase OAuth callbacks delivered to the Android custom URL scheme.
 * Supports PKCE query callbacks and implicit-flow tokens in the URL fragment.
 */
export const parseNativeOAuthCallback = (rawUrl: string): NativeOAuthCallback => {
    let url: URL;

    try {
        url = new URL(rawUrl);
    } catch {
        return null;
    }

    if (
        url.protocol !== 'com.wenodh.vibeon:' ||
        url.hostname !== 'auth' ||
        url.pathname.replace(/\\/$/, '') !== '/callback'
    ) {
        return null;
    }

    const query = url.searchParams;
    const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
    const params = [query, fragment];

    for (const source of params) {
        const error = source.get('error_description') || source.get('error');
        if (error) {
            return { type: 'error', message: error };
        }
    }

    const code = query.get('code');
    if (code) {
        return { type: 'code', code };
    }

    const accessToken = fragment.get('access_token');
    const refreshToken = fragment.get('refresh_token');
    if (accessToken && refreshToken) {
        return { type: 'session', accessToken, refreshToken };
    }

    return null;
};

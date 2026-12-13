import { describe, expect, it } from 'vitest';
import { parseNativeOAuthCallback } from './nativeOAuthCallback';

describe('parseNativeOAuthCallback', () => {
    it('parses a PKCE authorization code callback', () => {
        expect(parseNativeOAuthCallback('com.wenodh.vibeon://auth/callback?code=abc123'))
            .toEqual({ type: 'code', code: 'abc123' });
    });

    it('parses implicit-flow tokens from the URL fragment', () => {
        expect(parseNativeOAuthCallback(
            'com.wenodh.vibeon://auth/callback#access_token=access123&refresh_token=refresh456&token_type=bearer'
        )).toEqual({
            type: 'session',
            accessToken: 'access123',
            refreshToken: 'refresh456',
        });
    });

    it('surfaces OAuth errors from query parameters or fragment', () => {
        expect(parseNativeOAuthCallback(
            'com.wenodh.vibeon://auth/callback?error=access_denied&error_description=User%20cancelled'
        )).toEqual({ type: 'error', message: 'User cancelled' });
        expect(parseNativeOAuthCallback(
            'com.wenodh.vibeon://auth/callback#error=access_denied'
        )).toEqual({ type: 'error', message: 'access_denied' });
    });

    it('ignores unrelated or incomplete deep links', () => {
        expect(parseNativeOAuthCallback('https://example.com/auth/callback#access_token=a&refresh_token=b')).toBeNull();
        expect(parseNativeOAuthCallback('com.wenodh.vibeon://auth/callback#access_token=a')).toBeNull();
        expect(parseNativeOAuthCallback('not a url')).toBeNull();
    });
});

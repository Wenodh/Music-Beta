// Supabase Edge Function: get-ice-servers
// Issues authenticated, rate-limited TURN credentials. Signed-in users are
// quota-limited by account; guest sessions are quota-limited by client IP.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';

const allowedOrigins = new Set([
    'https://vibeonbywenodh.vercel.app',
    'capacitor://localhost',
    'http://localhost',
    'https://localhost',
    'http://localhost:5173',
]);

const jsonResponse = (body: unknown, status: number, origin?: string | null) => {
    const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    if (origin && allowedOrigins.has(origin)) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Vary', 'Origin');
    }
    return new Response(JSON.stringify(body), { status, headers });
};

const isAnonymousApiKey = (authorization: string, anonKey: string): boolean =>
    authorization === `Bearer ${anonKey}`;

const sha256Hex = async (value: string): Promise<string> => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

serve(async (req: Request) => {
    const origin = req.headers.get('origin');
    if (origin && !allowedOrigins.has(origin)) {
        return jsonResponse({ error: 'Origin is not allowed' }, 403, origin);
    }

    if (req.method === 'OPTIONS') {
        const headers = new Headers({
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
            'Access-Control-Max-Age': '86400',
            'Vary': 'Origin',
        });
        if (origin && allowedOrigins.has(origin)) headers.set('Access-Control-Allow-Origin', origin);
        return new Response('ok', { headers });
    }

    if (req.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405, origin);
    }

    try {
        const supabaseUrl = Deno.env.get('SUPABASE_URL');
        const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
        const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        const authorization = req.headers.get('authorization');

        if (!supabaseUrl || !anonKey || !serviceRoleKey || !authorization?.startsWith('Bearer ')) {
            return jsonResponse({ error: 'A valid Supabase session is required' }, 401, origin);
        }

        // The Supabase gateway validates the JWT signature. Resolve signed-in
        // users via Auth; allow the signed anon JWT for guest calling only.
        const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
            headers: { apikey: anonKey, Authorization: authorization },
        });

        let credentialSubject: string;
        let quotaBucket: string;
        let quotaLimit: number;
        if (userResponse.ok) {
            const user = await userResponse.json();
            if (typeof user?.id !== 'string') {
                return jsonResponse({ error: 'Authenticated user identity is unavailable' }, 401, origin);
            }
            credentialSubject = user.id;
            quotaBucket = `user:${user.id}`;
            quotaLimit = 20;
        } else if (isAnonymousApiKey(authorization, anonKey)) {
            // Prefer the platform-provided client address, never a caller body field.
            const forwardedFor = req.headers.get('x-forwarded-for');
            const forwardedAddresses = forwardedFor?.split(',').map((address) => address.trim()).filter(Boolean);
            const clientIp = req.headers.get('cf-connecting-ip')
                || forwardedAddresses?.at(-1);
            if (!clientIp) {
                return jsonResponse({ error: 'Unable to establish guest rate-limit identity' }, 503, origin);
            }
            const ipHash = await sha256Hex(`vibeon-turn:${clientIp}`);
            credentialSubject = `guest-${ipHash.slice(0, 32)}`;
            quotaBucket = `anon:${ipHash}`;
            quotaLimit = 20;
        } else {
            return jsonResponse({ error: 'Invalid or expired session' }, 401, origin);
        }

        // Atomic per-identity quota: 20 requests per 10-minute window.
        const quotaResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/consume_turn_credential_quota`, {
            method: 'POST',
            headers: {
                apikey: serviceRoleKey,
                Authorization: `Bearer ${serviceRoleKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                p_bucket_key: quotaBucket,
                p_window_seconds: 600,
                p_max_requests: quotaLimit,
            }),
        });
        if (!quotaResponse.ok) {
            console.error('[get-ice-servers] Quota check failed:', quotaResponse.status);
            return jsonResponse({ error: 'Credential service is temporarily unavailable' }, 503, origin);
        }
        if (await quotaResponse.json() !== true) {
            return jsonResponse({ error: 'Too many credential requests. Try again later.' }, 429, origin);
        }

        const meteredApiKey = Deno.env.get('METERED_API_KEY');
        const meteredDomain = Deno.env.get('METERED_DOMAIN') || 'vibeon.metered.live';

        if (meteredApiKey) {
            const response = await fetch(
                `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`
            );
            if (!response.ok) {
                console.error('[get-ice-servers] Metered credential provider failed:', response.status);
                return jsonResponse({ error: 'TURN credential provider is unavailable' }, 503, origin);
            }
            const providerData = await response.json();
            const iceServers = Array.isArray(providerData) ? providerData : providerData?.iceServers;
            if (!Array.isArray(iceServers) || iceServers.length === 0) {
                return jsonResponse({ error: 'TURN credential provider returned an invalid response' }, 502, origin);
            }
            return jsonResponse({ iceServers }, 200, origin);
        }

        const turnSecret = Deno.env.get('TURN_SHARED_SECRET');
        const turnRealm = Deno.env.get('TURN_REALM') || 'turn.vibeon.app';
        if (turnSecret) {
            const ttlSeconds = 60 * 60;
            const username = `${Math.floor(Date.now() / 1000) + ttlSeconds}:${credentialSubject}`;
            const cryptoKey = await crypto.subtle.importKey(
                'raw',
                new TextEncoder().encode(turnSecret),
                { name: 'HMAC', hash: 'SHA-1' },
                false,
                ['sign']
            );
            const signature = await crypto.subtle.sign(
                'HMAC',
                cryptoKey,
                new TextEncoder().encode(username)
            );
            const credential = btoa(String.fromCharCode(...new Uint8Array(signature)));
            const iceServers = [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: `turn:${turnRealm}:3478?transport=udp`, username, credential },
                { urls: `turn:${turnRealm}:3478?transport=tcp`, username, credential },
                { urls: `turns:${turnRealm}:443?transport=tcp`, username, credential },
            ];
            return jsonResponse({ iceServers }, 200, origin);
        }

        // STUN-only fallback avoids shipping a shared public TURN credential.
        return jsonResponse({
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
            ],
            warning: 'TURN is not configured; calls may fail behind restrictive NATs.',
        }, 200, origin);
    } catch (error) {
        console.error('[get-ice-servers] Credential issuance failed:', error);
        return jsonResponse({ error: 'Unable to issue ICE server credentials' }, 500, origin);
    }
});

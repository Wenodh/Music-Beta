import { createClient } from '@supabase/supabase-js';

/**
 * Supabase client initialization.
 *
 * Vite embeds these public client settings into both the web build and the
 * Capacitor Android assets. Never silently fall back to a fake project URL:
 * that creates misleading Realtime transport failures and broken OAuth URLs.
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

const isValidSupabaseUrl = (value: string | undefined): value is string => {
    if (!value || value.includes('placeholder')) return false;

    try {
        const parsed = new URL(value);
        return parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'localhost');
    } catch {
        return false;
    }
};

if (!isValidSupabaseUrl(supabaseUrl) || !supabaseAnonKey || supabaseAnonKey === 'placeholder') {
    throw new Error(
        '[Vibe On] Supabase configuration is missing or invalid. ' +
        'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY before building ' +
        'the web app or Android package. Check the build environment; do not ' +
        'use placeholder values.'
    );
}

export const isSupabaseConfigured = true;
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

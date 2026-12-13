/** @type {import('vite').UserConfig} */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/** Fail the production build instead of shipping a Capacitor bundle pointed at a fake Supabase host. */
const validateSupabaseBuildConfig = {
    name: 'validate-supabase-build-config',
    configResolved(config: { command: string; env: Record<string, string> }) {
        if (config.command !== 'build') return;

        const url = config.env.VITE_SUPABASE_URL?.trim();
        const anonKey = config.env.VITE_SUPABASE_ANON_KEY?.trim();
        let validUrl = false;

        try {
            const parsed = new URL(url || '');
            validUrl = (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && parsed.hostname === 'localhost'))
                && !parsed.hostname.includes('placeholder');
        } catch {
            validUrl = false;
        }

        if (!validUrl || !anonKey || anonKey === 'placeholder') {
            throw new Error(
                '[Vibe On] Build blocked: configure valid VITE_SUPABASE_URL and ' +
                'VITE_SUPABASE_ANON_KEY in the build environment before creating ' +
                'web or Android assets.'
            );
        }
    },
};

// https://vitejs.dev/config/
export default defineConfig({
    build: {
        rollupOptions: {
            output: {
                manualChunks: {
                    'vendor-react': ['react', 'react-dom', 'react-router-dom'],
                    'vendor-redux': ['@reduxjs/toolkit', 'react-redux', 'redux-persist'],
                    'vendor-framer': ['framer-motion'],
                    'vendor-supabase': ['@supabase/supabase-js'],
                    'vendor-utils': ['axios', 'lodash', 'colorthief'],
                }
            }
        },
        chunkSizeWarningLimit: 600,
    },
    plugins: [
        validateSupabaseBuildConfig,
        tailwindcss(),
        react(),
        VitePWA({
            // Keep a waiting worker until playback and calls are idle.
            registerType: 'prompt',
            injectRegister: null,
            includeAssets: [
                'ios/60.png',
                'ios/180.png',
                'vibeon-logo.png',
            ],
            workbox: {
                globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
                runtimeCaching: [
                    {
                        // Cache JSON API responses from both configured providers, never audio streams.
                        urlPattern: /^https:\/\/(?:elitejiosaavn-api|jiosaavn-api-cyan-theta)\.vercel\.app\/api\/.*/i,
                        handler: 'NetworkFirst',
                        options: {
                            cacheName: 'jiosaavn-json-api-v1',
                            networkTimeoutSeconds: 4,
                            cacheableResponse: { statuses: [0, 200] },
                            expiration: {
                                maxEntries: 200,
                                maxAgeSeconds: 60 * 60 * 24
                            }
                        }
                    },
                    {
                        urlPattern: /^https:\/\/(www\.)?jiosaavn\.com\/.*\.jpg/i,
                        handler: 'CacheFirst',
                        options: {
                            cacheName: 'image-cache',
                            expiration: {
                                maxEntries: 200,
                                maxAgeSeconds: 60 * 60 * 24 * 7 // 7 days
                            }
                        }
                    }
                ]
            },
            manifest: {
                name: 'Vibe On',
                short_name: 'Vibe On',
                description: 'A modern music streaming app with Glassmorphism UI',
                theme_color: '#ef4444',
                background_color: '#ffffff',
                display: 'standalone',
                scope: '/',
                start_url: '/',
                orientation: 'portrait',
                icons: [
                    {
                        src: '/android/android-launchericon-192-192.png',
                        sizes: '192x192',
                        type: 'image/png',
                        purpose: 'any maskable'
                    },
                    {
                        src: '/android/android-launchericon-512-512.png',
                        sizes: '512x512',
                        type: 'image/png',
                        purpose: 'any maskable'
                    },
                ],
            },
        }),
    ],
});

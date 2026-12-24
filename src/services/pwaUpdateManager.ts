import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';

interface PwaUpdateStore {
    getState: () => {
        musicPlayer: { isPlaying: boolean };
        friends: { isCallActive: boolean; incomingCall: unknown; waitingCall: unknown };
    };
    subscribe: (listener: () => void) => () => void;
}

/**
 * Activate PWA updates only after playback and calling have been idle for a
 * short grace period. The packaged Capacitor app does not register a web SW.
 */
export function initializePwaUpdateManager(store: PwaUpdateStore): () => void {
    if (Capacitor.isNativePlatform() || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
        return () => undefined;
    }

    let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
    let updatePending = false;
    let applyingUpdate = false;
    let idleTimer: number | null = null;
    let updateCheckTimer: number | null = null;

    const clearIdleTimer = () => {
        if (idleTimer !== null) {
            window.clearTimeout(idleTimer);
            idleTimer = null;
        }
    };

    const isPlaybackOrCallActive = () => {
        const state = store.getState();
        return state.musicPlayer.isPlaying
            || state.friends.isCallActive
            || Boolean(state.friends.incomingCall)
            || Boolean(state.friends.waitingCall);
    };

    const applyWhenSafe = () => {
        if (!updatePending || applyingUpdate || !updateSW) return;
        if (isPlaybackOrCallActive() || document.visibilityState !== 'visible') {
            clearIdleTimer();
            return;
        }
        if (idleTimer !== null) return;

        // Give a just-started playback/call a chance to update Redux before reload.
        idleTimer = window.setTimeout(() => {
            idleTimer = null;
            if (!updatePending || applyingUpdate || isPlaybackOrCallActive() || document.visibilityState !== 'visible') {
                return;
            }
            applyingUpdate = true;
            void updateSW?.(true).catch((error) => {
                applyingUpdate = false;
                console.warn('[PWA] Deferred update activation failed:', error);
            });
        }, 5000);
    };

    updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
            updatePending = true;
            applyWhenSafe();
        },
        onRegisteredSW(_swUrl, registration) {
            if (!registration) return;
            updateCheckTimer = window.setInterval(() => {
                if (document.visibilityState === 'visible') {
                    void registration.update().catch((error) => {
                        console.warn('[PWA] Background update check failed:', error);
                    });
                }
            }, 60 * 60 * 1000);
        },
        onRegisterError(error) {
            console.warn('[PWA] Service worker registration failed:', error);
        },
    });

    const unsubscribe = store.subscribe(applyWhenSafe);
    const handleVisibilityChange = () => applyWhenSafe();
    window.addEventListener('focus', applyWhenSafe);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Covers a fast worker update that becomes available during registration.
    applyWhenSafe();

    return () => {
        clearIdleTimer();
        if (updateCheckTimer !== null) window.clearInterval(updateCheckTimer);
        unsubscribe();
        window.removeEventListener('focus', applyWhenSafe);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
}

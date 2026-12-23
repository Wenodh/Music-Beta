import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import Navbar from './components/Navbar';
import Player from './components/Player';
import BottomBar from './components/BottomBar';
import SearchSection from './components/SearchSection';
import { SpeedInsights } from '@vercel/speed-insights/react';
import ErrorBoundary from './components/ErrorBoundary';
import { Provider } from 'react-redux';
import { persistor, store } from './store';
import { PersistGate } from 'redux-persist/integration/react';
import { motion, AnimatePresence } from 'framer-motion';
import ToastContainer from './components/toast/ToastContainer';
import MiniPlayer from './components/MiniPlayer';
import { showToast, removeToast, closePlaylistModal, setLyricsOpen, setEqualizerOpen, setPlayerExpanded, setSessionModalOpen, setImportExportModalOpen } from './features/ui/uiSlice';
import { backNavigationService } from './services/backNavigationService';
import { nativeMediaSession } from './services/nativeMediaSessionService';
import { useBackHandler } from './hooks/useBackHandler';
import { setSettingsOpen, setQueueOpen } from './features/musicplayer/musicPlayerSlice';
import { setIsCallScreenExpanded, setIsFriendsModalOpen, setIncomingCall } from './features/friends/friendsSlice';
import { useAppSelector, useAppDispatch } from './hooks/redux';
import { DirectCommunicationProvider } from './hooks/useDirectCommunication';
import { useFriendPresence } from './hooks/useFriendPresence';
import { getOfflineSongs } from './utils/db';
import { setDownloadedIds, addDownloadedId } from './features/library/librarySlice';
import { downloadManager } from './services/downloadManager';
import { syncLibrary } from './features/library/libraryActions';
import { supabase } from './lib/supabase';
import { setListeningAnalyticsUserId } from './services/listeningEventStore';
import { setError, setUser } from './features/auth/authSlice';
import { parseNativeOAuthCallback } from './features/auth/nativeOAuthCallback';
import { joinSession } from './features/session/sessionSlice';
import { hexToRgb } from './utils/colorUtils';
import { Browser } from '@capacitor/browser';
import { Logger } from './lib/logger';
import { reportAppError } from './services/errorHandlingService';

const CHUNK_RELOAD_KEY = 'vibeon:chunk-reload-at';

const lazyRetry = (componentImport: () => Promise<any>) => {
    return lazy(async () => {
        try {
            return await componentImport();
        } catch (error) {
            reportAppError(error, 'lazy-component-import');
            const message = error instanceof Error ? error.message : String(error);
            const isChunkFailure = /chunk|dynamically imported module|loading css|module script/i.test(message);
            if (isChunkFailure) {
                try {
                    const lastReloadAt = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
                    // Permit one recovery reload per minute; never trap users in a reload loop.
                    if (Date.now() - lastReloadAt > 60_000) {
                        sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
                        window.location.reload();
                        return { default: () => null };
                    }
                } catch {
                    // Storage can be unavailable in private browsing; surface the error instead.
                }
            }
            throw error;
        }
    });
};

const Home = lazyRetry(() => import('./pages/Home'));
const Explore = lazyRetry(() => import('./pages/Explore'));
const AlbumDetails = lazyRetry(() => import('./pages/AlbumDetails'));
const ArtistPage = lazyRetry(() => import('./pages/ArtistPage'));
const PlaylistPage = lazyRetry(() => import('./pages/PlaylistPage'));
const Library = lazyRetry(() => import('./pages/Library'));
const Profile = lazyRetry(() => import('./pages/Profile'));
const Search = lazyRetry(() => import('./pages/Search'));
const SongGlobe = lazyRetry(() => import('./pages/SongGlobe'));
const PrivacyPolicy = lazyRetry(() => import('./pages/PrivacyPolicy'));
const Community = lazy(() => import('./pages/Community'));
const ListeningStats = lazyRetry(() => import('./pages/ListeningStats'));
const ArcadeHome = lazyRetry(() => import('./features/arcade/pages/ArcadeHome').then(m => ({ default: m.ArcadeHome })));
const ArcadeGameView = lazyRetry(() => import('./features/arcade/pages/ArcadeGameView').then(m => ({ default: m.ArcadeGameView })));

// Lazy load UI components
const SettingsDrawer = lazyRetry(() => import('./components/SettingsDrawer'));
const Queue = lazyRetry(() => import('./components/Queue'));
const Equalizer = lazyRetry(() => import('./components/Equalizer'));
const AddToPlaylistModal = lazyRetry(() => import('./components/modals/AddToPlaylistModal'));
const ImportExportModal = lazyRetry(() => import('./components/modals/ImportExportModal').then(m => ({ default: m.ImportExportModal })));
const FriendsModal = lazyRetry(() => import('./components/modals/FriendsModal').then(m => ({ default: m.FriendsModal })));
const IncomingCallModal = lazyRetry(() => import('./components/modals/IncomingCallModal').then(m => ({ default: m.IncomingCallModal })));
const ActiveCallModal = lazyRetry(() => import('./components/modals/ActiveCallModal').then(m => ({ default: m.ActiveCallModal })));
import { ActiveCallBar } from './components/ActiveCallBar';
import { VideoPipOverlay } from './components/calling/VideoPipOverlay';

const PageWrapper = ({ children }: { children: React.ReactNode }) => (
    <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="will-change-opacity"
    >
        {children}
    </motion.div>
);

import { CardSkeleton, PageHeaderSkeleton } from './components/Skeleton';

const AnimatedRoutes = () => {
    const location = useLocation();
    return (
        <AnimatePresence mode="wait">
            <Routes location={location} key={location.pathname}>
                <Route
                    path="/"
                    element={
                        <Suspense fallback={<div className="p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">{Array.from({ length: 10 }).map((_, i) => <CardSkeleton key={i} />)}</div>}>
                            <PageWrapper><Home /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/stats"
                    element={
                        <Suspense fallback={<div className="p-6 text-center"><div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto" /></div>}>
                            <PageWrapper><ListeningStats /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/globe"
                    element={
                        <Suspense fallback={<div className="p-10 text-center"><div className="w-64 h-64 mx-auto rounded-full bg-white/5 animate-pulse" /></div>}>
                            <PageWrapper><SongGlobe /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/search"
                    element={
                        <Suspense fallback={<div className="p-4 space-y-4">{Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} />)}</div>}>
                            <PageWrapper><Search /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/explore"
                    element={
                        <Suspense fallback={<div className="p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">{Array.from({ length: 10 }).map((_, i) => <CardSkeleton key={i} />)}</div>}>
                            <PageWrapper><Explore /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/albums/:id"
                    element={
                        <Suspense fallback={<div className="p-4"><PageHeaderSkeleton /></div>}>
                            <PageWrapper><AlbumDetails /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/library"
                    element={
                        <Suspense fallback={<div className="p-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">{Array.from({ length: 8 }).map((_, i) => <CardSkeleton key={i} />)}</div>}>
                            <PageWrapper><Library /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/artists/:id"
                    element={
                        <Suspense fallback={<div className="p-4"><PageHeaderSkeleton /></div>}>
                            <PageWrapper><ArtistPage /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/playlists/:id"
                    element={
                        <Suspense fallback={<div className="p-4"><PageHeaderSkeleton /></div>}>
                            <PageWrapper><PlaylistPage /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/profile"
                    element={
                        <Suspense fallback={<div className="p-4"><PageHeaderSkeleton /></div>}>
                            <PageWrapper><Profile /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/arcade"
                    element={
                        <Suspense fallback={<div className="p-6 text-center"><div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto" /></div>}>
                            <PageWrapper><ArcadeHome /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/arcade/:gameId"
                    element={
                        <Suspense fallback={<div className="p-6 text-center"><div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto" /></div>}>
                            <PageWrapper><ArcadeGameView /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/privacy"
                    element={
                        <Suspense fallback={<div className="p-6 space-y-4 max-w-3xl mx-auto"><div className="h-8 w-1/3 bg-white/5 animate-pulse rounded" /><div className="h-4 w-full bg-white/5 animate-pulse rounded" /><div className="h-4 w-5/6 bg-white/5 animate-pulse rounded" /></div>}>
                            <PageWrapper><PrivacyPolicy /></PageWrapper>
                        </Suspense>
                    }
                />
                <Route
                    path="/community"
                    element={
                        <Suspense fallback={<div className="p-6 text-center"><div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto" /></div>}>
                            <PageWrapper><Community /></PageWrapper>
                        </Suspense>
                    }
                />
            </Routes>
        </AnimatePresence>
    );
};

const LocationAwareNavbar = () => {
    const location = useLocation();
    const isSearchPage = location.pathname === '/search';
    return <Navbar isVisible={true} focusSearch={isSearchPage} />;
};

export const AppContent = () => {
    const dispatch = useAppDispatch();
    // Mount real-time presence & playback status broadcasting for social layer
    useFriendPresence();

    const { toasts, playlistModal, isLyricsOpen, isPlayerExpanded, isEqualizerOpen, isSessionModalOpen, isImportExportModalOpen, theme, mobileNavPosition = 'bottom' } = useAppSelector(state => state.ui);
    const { currentSong, isSettingsOpen, isQueueOpen, preferredQuality, downloadSettings } = useAppSelector(state => state.musicPlayer);
    const { isCallActive, isCallScreenExpanded, isFriendsModalOpen, incomingCall } = useAppSelector(state => state.friends);
    const wifiOnly = downloadSettings?.wifiOnly ?? false;
    const maxConcurrency = downloadSettings?.maxConcurrency ?? 3;
    const [isMiniPlayerOpen, setIsMiniPlayerOpen] = useState(false);

    // Register Global Modals with the centralized Back Navigation Manager
    useBackHandler(isCallActive && isCallScreenExpanded, {
        id: 'active-call-fullscreen',
        priority: 450,
        onBack: () => {
            dispatch(setIsCallScreenExpanded(false));
        },
    });

    useBackHandler(Boolean(incomingCall), {
        id: 'incoming-call',
        priority: 440,
        onBack: () => {
            // Dismiss incoming call modal safely without answering or disconnecting
            dispatch(setIncomingCall(null));
        },
    });

    useBackHandler(isFriendsModalOpen, {
        id: 'friends-modal',
        priority: 420,
        onBack: () => {
            dispatch(setIsFriendsModalOpen(false));
        },
    });

    useBackHandler(isImportExportModalOpen, {
        id: 'import-export-modal',
        priority: 410,
        onBack: () => {
            dispatch(setImportExportModalOpen(false));
        },
    });

    useBackHandler(playlistModal.isOpen, {
        id: 'playlist-modal',
        priority: 400,
        onBack: () => {
            dispatch(closePlaylistModal());
        },
    });

    useBackHandler(isSessionModalOpen, {
        id: 'session-modal',
        priority: 390,
        onBack: () => {
            dispatch(setSessionModalOpen(false));
        },
    });

    useBackHandler(isEqualizerOpen, {
        id: 'equalizer-panel',
        priority: 380,
        onBack: () => {
            dispatch(setEqualizerOpen(false));
        },
    });

    useBackHandler(isLyricsOpen, {
        id: 'lyrics-panel',
        priority: 370,
        onBack: () => {
            dispatch(setLyricsOpen(false));
        },
    });

    useBackHandler(isQueueOpen, {
        id: 'queue-drawer',
        priority: 360,
        onBack: () => {
            dispatch(setQueueOpen(false));
        },
    });

    useBackHandler(isSettingsOpen, {
        id: 'settings-drawer',
        priority: 350,
        onBack: () => {
            dispatch(setSettingsOpen(false));
        },
    });

    useBackHandler(isPlayerExpanded, {
        id: 'player-expanded',
        priority: 340,
        onBack: () => {
            dispatch(setPlayerExpanded(false));
        },
    });

    const navigate = useNavigate();
    const location = useLocation();
    const navigationType = useNavigationType();

    // Use a ref to keep track of our in-app route history stack
    const historyStackRef = useRef<string[]>([location.pathname]);

    // Track the current state of overlays and routes in refs so the back-button listener callback
    // (which registers once) always has access to the most up-to-date state.
    const stateRef = useRef({
        pathname: location.pathname,
        isPlayerExpanded,
        isSettingsOpen,
        isQueueOpen,
        isEqualizerOpen,
        isLyricsOpen,
        playlistModalOpen: playlistModal.isOpen,
        isSessionModalOpen,
        isImportExportModalOpen,
        isCallActive,
        isCallScreenExpanded,
        isFriendsModalOpen,
        hasIncomingCall: Boolean(incomingCall),
    });

    useEffect(() => {
        stateRef.current = {
            pathname: location.pathname,
            isPlayerExpanded,
            isSettingsOpen,
            isQueueOpen,
            isEqualizerOpen,
            isLyricsOpen,
            playlistModalOpen: playlistModal.isOpen,
            isSessionModalOpen,
            isImportExportModalOpen,
            isCallActive,
            isCallScreenExpanded,
            isFriendsModalOpen,
            hasIncomingCall: Boolean(incomingCall),
        };
    }, [
        location.pathname,
        isPlayerExpanded,
        isSettingsOpen,
        isQueueOpen,
        isEqualizerOpen,
        isLyricsOpen,
        playlistModal.isOpen,
        isSessionModalOpen,
        isImportExportModalOpen,
        isCallActive,
        isCallScreenExpanded,
        isFriendsModalOpen,
        incomingCall,
    ]);

    // Keep track of our route history
    useEffect(() => {
        const currentPath = location.pathname;
        const stack = historyStackRef.current;

        if (navigationType === 'PUSH') {
            stack.push(currentPath);
        } else if (navigationType === 'REPLACE') {
            if (stack.length > 0) {
                stack[stack.length - 1] = currentPath;
            } else {
                stack.push(currentPath);
            }
        } else if (navigationType === 'POP') {
            const index = stack.lastIndexOf(currentPath);
            if (index !== -1) {
                historyStackRef.current = stack.slice(0, index + 1);
            } else {
                // If the path was not in stack, treat it as the new root of the stack
                historyStackRef.current = [currentPath];
            }
        }
    }, [location.pathname, navigationType]);

    // Capacitor Native Android back button listener
    useEffect(() => {
        if (!Capacitor.isNativePlatform()) {
            return;
        }

        let isMounted = true;
        let backListenerHandle: any = null;

        const registerListener = async () => {
            const handle = await CapApp.addListener('backButton', () => {
                // Check if centralized BackNavigationService has any active overlays to dismiss first
                if (backNavigationService.hasActiveOverlays()) {
                    const dismissed = backNavigationService.handleBack();
                    if (dismissed) return;
                }

                const {
                    pathname,
                    isPlayerExpanded: playerOpen,
                    isSettingsOpen: settingsOpen,
                    isQueueOpen: queueOpen,
                    isEqualizerOpen: eqOpen,
                    isLyricsOpen: lyricsOpen,
                    playlistModalOpen: playlistOpen,
                    isSessionModalOpen: sessionOpen,
                } = stateRef.current;

                // 1. Close/minimize active overlays first (fallback if not registered in backNavigationService)
                const {
                    isCallActive: callActive,
                    isCallScreenExpanded: callExpanded,
                    isFriendsModalOpen: friendsOpen,
                    hasIncomingCall: incomingActive,
                } = stateRef.current;

                // Priority 1: If in full-screen call, minimize to ActiveCallBar without disconnecting
                if (callActive && callExpanded) {
                    dispatch(setIsCallScreenExpanded(false));
                    return;
                }

                // Priority 2: If incoming call is ringing, do not silently accept/terminate (consume back event)
                if (incomingActive) {
                    return;
                }

                // Priority 3: If friends modal is open, dismiss it
                if (friendsOpen) {
                    dispatch(setIsFriendsModalOpen(false));
                    return;
                }

                // VIBE-BUG-011: Include ImportExportModal in Android back button priority handling
                if (stateRef.current.isImportExportModalOpen) {
                    dispatch(setImportExportModalOpen(false));
                    return;
                }

                if (playlistOpen) {
                    dispatch(closePlaylistModal());
                    return;
                }
                if (sessionOpen) {
                    dispatch(setSessionModalOpen(false));
                    return;
                }
                if (eqOpen) {
                    dispatch(setEqualizerOpen(false));
                    return;
                }
                if (lyricsOpen) {
                    dispatch(setLyricsOpen(false));
                    return;
                }
                if (queueOpen) {
                    dispatch(setQueueOpen(false));
                    return;
                }
                if (settingsOpen) {
                    dispatch(setSettingsOpen(false));
                    return;
                }
                if (playerOpen) {
                    dispatch(setPlayerExpanded(false));
                    return;
                }

                // 2. Route Navigation
                const stack = historyStackRef.current;
                if (stack.length > 1) {
                    // There is in-app history, so navigate back
                    navigate(-1);
                } else if (pathname !== '/') {
                    // Deep-linked fallback: no history and current page is not home, go to "/"
                    navigate('/', { replace: true });
                } else {
                    // Already at "/" and no history: allow app to exit
                    CapApp.exitApp();
                }
            });

            if (!isMounted) {
                handle.remove();
            } else {
                backListenerHandle = handle;
            }
        };

        registerListener();

        return () => {
            isMounted = false;
            if (backListenerHandle) {
                backListenerHandle.remove();
            }
        };
    }, [dispatch, navigate]);

    // Initialize Centralized Back Navigation Service for browser popstate, Alt+Left, and Escape
    useEffect(() => {
        const cleanup = backNavigationService.init();

        // Check and prompt for Android 13+ notification permissions on native launch
        if (Capacitor.isNativePlatform()) {
            nativeMediaSession.checkAndRequestNotificationPermissions().catch(() => {});
        }

        return () => {
            cleanup();
        };
    }, []);

    // Scroll Lock when overlays are open
    useEffect(() => {
        const shouldLock = isPlayerExpanded || isSettingsOpen || isQueueOpen || isEqualizerOpen || isLyricsOpen || playlistModal.isOpen || isSessionModalOpen;
        if (shouldLock) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = '';
        }
        return () => {
            document.body.style.overflow = '';
        };
    }, [isPlayerExpanded, isSettingsOpen, isQueueOpen, isEqualizerOpen, isLyricsOpen, playlistModal.isOpen, isSessionModalOpen]);

    // Capacitor Native Android deep links for Google OAuth callbacks.
    // Supabase may return either a PKCE code in the query string or tokens in the fragment.
    useEffect(() => {
        if (!Capacitor.isNativePlatform()) {
            return;
        }

        let isMounted = true;
        let urlListenerHandle: { remove: () => Promise<void> } | null = null;
        const processedUrls = new Set<string>();

        const processOAuthCallback = async (callbackUrl: string) => {
            if (!isMounted || processedUrls.has(callbackUrl)) return;

            const callback = parseNativeOAuthCallback(callbackUrl);
            if (!callback) return;

            processedUrls.add(callbackUrl);

            try {
                if (callback.type === 'error') {
                    throw new Error(callback.message);
                }

                if (callback.type === 'code') {
                    Logger.info('OAuth authorization code received; exchanging it for a session.');
                    const { error } = await supabase.auth.exchangeCodeForSession(callback.code);
                    if (error) throw error;
                } else {
                    Logger.info('OAuth tokens received; establishing Supabase session.');
                    const { error } = await supabase.auth.setSession({
                        access_token: callback.accessToken,
                        refresh_token: callback.refreshToken,
                    });
                    if (error) throw error;
                }

                Logger.info('Native OAuth callback processed successfully.');
                // onAuthStateChange updates Redux when Supabase emits SIGNED_IN.
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                Logger.error('Native OAuth callback processing failed', { error: message });
                dispatch(setError(message));
            } finally {
                await Browser.close().catch(err => {
                    Logger.warn('Unable to close native OAuth browser', {
                        error: err instanceof Error ? err.message : String(err),
                    });
                });
            }
        };

        const registerUrlListener = async () => {
            try {
                const handle = await CapApp.addListener('appUrlOpen', ({ url }) => {
                    // Never log the callback URL: it can contain bearer tokens.
                    Logger.info('Native OAuth deep link received.');
                    void processOAuthCallback(url);
                });

                if (!isMounted) {
                    await handle.remove();
                } else {
                    urlListenerHandle = handle;
                }

                // Also handle OAuth redirects that launch a cold/stopped Android process.
                const launch = await CapApp.getLaunchUrl();
                if (launch?.url) {
                    void processOAuthCallback(launch.url);
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                Logger.error('Unable to register native OAuth deep-link listener', { error: message });
                dispatch(setError(message));
            }
        };

        void registerUrlListener();

        return () => {
            isMounted = false;
            if (urlListenerHandle) {
                void urlListenerHandle.remove();
            }
        };
    }, [dispatch]);

    useEffect(() => {
        // Handle direct room links
        const params = new URLSearchParams(window.location.search);
        const room = params.get('room');
        if (room && room.length === 6) {
            dispatch(joinSession(room.toUpperCase()));
            // Clear the param from URL without refreshing
            const newurl = window.location.protocol + "//" + window.location.host + window.location.pathname;
            window.history.pushState({path:newurl},'',newurl);
        }

        // Sync Offline Downloads & Initialize Download Manager
        downloadManager.init((songId) => {
            dispatch(addDownloadedId(songId));
        });

        getOfflineSongs().then(songs => {
            const ids = songs.map(s => s.id);
            dispatch(setDownloadedIds(ids));
        });

        // Supabase Auth Listener
        supabase.auth.getSession().then(({ data: { session } }) => {
            dispatch(setUser(session?.user ?? null));
            setListeningAnalyticsUserId(session?.user.id ?? null);
        });

        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            dispatch(setUser(session?.user ?? null));
            setListeningAnalyticsUserId(session?.user.id ?? null);
            if (event === 'SIGNED_IN' && session?.user) {
                // Merge local library with cloud on sign in
                dispatch(syncLibrary({ merge: true }) as any);
            }
        });

        const handleOnline = () => {
            const state = store.getState();
            if (state.auth.user) {
                // Trigger silent library and settings sync on reconnect
                dispatch(syncLibrary({ merge: true, silent: true }) as any);
            }
        };

        window.addEventListener('online', handleOnline);

        return () => {
            window.removeEventListener('online', handleOnline);
            subscription.unsubscribe();
        };
    }, [dispatch]);

    useEffect(() => {
        downloadManager.setWifiOnly(wifiOnly);
    }, [wifiOnly]);

    useEffect(() => {
        downloadManager.setMaxConcurrency(maxConcurrency);
    }, [maxConcurrency]);

    useEffect(() => {
        downloadManager.setPreferredQuality(preferredQuality);
    }, [preferredQuality]);

    useEffect(() => {
        if (!theme) return;

        if (theme.darkMode) {
            document.documentElement.classList.add('dark');
        } else {
            document.documentElement.classList.remove('dark');
        }

        if (theme.isOled && theme.darkMode) {
            document.body.classList.add('oled-mode');
        } else {
            document.body.classList.remove('oled-mode');
        }
    }, [theme?.darkMode, theme?.isOled]);

    const getFontStyle = () => {
        if (!theme?.fontStyle || theme.fontStyle === 'Standard') {
            return 'inherit';
        }
        return `'${theme.fontStyle}', cursive`;
    };

    // Calculate dynamic bottom-bar-height and player-pill-bottom based on mobile dock placement
    const isDockAtBottom = mobileNavPosition === 'bottom' || mobileNavPosition === 'bottom-left' || mobileNavPosition === 'bottom-right';
    const dynamicBottomHeight = isDockAtBottom
        ? (currentSong ? 'calc(148px + env(safe-area-inset-bottom))' : 'calc(70px + env(safe-area-inset-bottom))')
        : (currentSong ? 'calc(90px + env(safe-area-inset-bottom))' : 'calc(20px + env(safe-area-inset-bottom))');
    const dynamicPlayerPillBottom = isDockAtBottom
        ? 'calc(70px + env(safe-area-inset-bottom))'
        : 'calc(16px + env(safe-area-inset-bottom))';

    return (
        <div
            className={`dark:text-white min-h-screen font-sans selection:bg-primary selection:text-white pb-[var(--bottom-bar-height)] md:pb-24 transition-colors duration-500 ${theme?.isOled ? 'dark:!bg-black' : 'dark:bg-gray-950'}`}
            style={{
                '--accent-color': theme?.accentColor || '#ef4444',
                '--accent-rgb': hexToRgb(theme?.accentColor || '#ef4444'),
                '--bottom-bar-height': dynamicBottomHeight,
                '--player-pill-bottom': dynamicPlayerPillBottom,
                paddingTop: mobileNavPosition === 'top' ? 'calc(var(--navbar-height, 80px) + 56px)' : 'var(--navbar-height, 80px)',
                fontFamily: getFontStyle()
            } as React.CSSProperties}
        >
                <LocationAwareNavbar />
                <BottomBar />
                <SearchSection />
                <main className="max-w-7xl mx-auto px-2 sm:px-4">
                    <AnimatePresence mode="wait">
                        <AnimatedRoutes />
                    </AnimatePresence>
                </main>
                <Player onShowMiniPlayer={() => setIsMiniPlayerOpen(true)} />
                <AnimatePresence>
                    {isMiniPlayerOpen && <MiniPlayer onClose={() => setIsMiniPlayerOpen(false)} />}
                </AnimatePresence>

                <Suspense fallback={null}>
                    <SettingsDrawer />
                    <Queue />
                    <Equalizer />
                    <FriendsModal />
                    <IncomingCallModal />
                    <ActiveCallModal />
                    <ActiveCallBar />
                    <VideoPipOverlay />
                    <ImportExportModal />
                    <AddToPlaylistModal
                        song={playlistModal.song}
                        bulkSongs={playlistModal.bulkSongs}
                        onClose={() => dispatch(closePlaylistModal())}
                        onSuccess={(name: string) => dispatch(showToast({ message: `Added to ${name}` }))}
                        onError={(msg: string) => dispatch(showToast({ message: msg, type: 'error' }))}
                    />
                </Suspense>

                <ToastContainer
                    toasts={toasts}
                    removeToast={(id) => dispatch(removeToast(id))}
                />
        </div>
    );
};

export default function App() {
    return (
        <ErrorBoundary>
            <Provider store={store}>
                <PersistGate loading={null} persistor={persistor}>
                    <DirectCommunicationProvider>
                        <BrowserRouter>
                            <AppContent />
                        </BrowserRouter>
                        <SpeedInsights />
                    </DirectCommunicationProvider>
                </PersistGate>
            </Provider>
        </ErrorBoundary>
    );
}

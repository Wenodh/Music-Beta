import { BiRepeat } from 'react-icons/bi';
import { IoMdSkipBackward, IoMdSkipForward } from 'react-icons/io';
import { PiShuffleBold, PiRepeatOnceBold } from 'react-icons/pi';
import { FaPlay, FaPause } from 'react-icons/fa';
import { HiSpeakerWave, HiSpeakerXMark } from 'react-icons/hi2';
import { LuHardDriveDownload } from 'react-icons/lu';
import { audioEngine, isWebAudioEligibleSource } from '../services/audioEngine';
import { AiOutlineLoading3Quarters } from 'react-icons/ai';
import { IoEllipsisVertical } from 'react-icons/io5';
import { RiShareForwardLine } from 'react-icons/ri';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useAppSelector, useAppDispatch } from '../hooks/redux';
import {
    playMusic,
    pauseMusic,
    setCurrentTime,
    setPlaybackSpeed,
    setSongRadioEnabled,
    setVisualizerStyle,
    toggleRepeatMode,
    toggleShuffle,
    nextSong,
    prevSong as prevSongAction,
    setSleepTimer,
    setVolume,
    toggleMute as toggleVolumeMute,
    addToQueue,
} from '../features/musicplayer/musicPlayerSlice';
import SleepTimer from './SleepTimer';
import { motion, AnimatePresence } from 'framer-motion';
import { HiQueueList } from 'react-icons/hi2';
import { MdOutlineGraphicEq, MdOutlineCloseFullscreen, MdBarChart, MdShowChart, MdBubbleChart, MdDonutLarge, MdApps } from 'react-icons/md';
import { MdOutlineLyrics } from 'react-icons/md';
import { IoHeartOutline, IoHeart, IoAddCircleOutline, IoClose } from 'react-icons/io5';
import { musicApiService } from '../services/musicApiService';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { nativeMediaSession } from '../services/nativeMediaSessionService';
import { nativePlaybackService, isCurrentNativeTrackEvent } from '../services/nativePlaybackService';
import { setRecommendations, setQueueOpen } from '../features/musicplayer/musicPlayerSlice';
import { getOfflineSong } from '../utils/db';
import Visualizer from './Visualizer';
import MobileNowPlaying from './MobileNowPlaying';
import Lyrics from './Lyrics';
import ProgressScrubber from './ProgressScrubber';
import VolumeSlider from './VolumeSlider';
import { getPlaybackPositionSnapshot, publishPlaybackPosition } from '../services/playbackPositionStore';
import { savePlaybackCheckpoint } from '../services/playbackCheckpoint';
import Marquee from './Marquee';
import SessionModal from './modals/SessionModal';
import { useSession } from '../hooks/useSession';
import { IoPeopleOutline } from 'react-icons/io5';
import { toggleFavoriteCloud } from '../features/library/libraryActions';
import { openPlaylistModal, setEqualizerOpen, setLyricsOpen, setAccentColor, setPlayerExpanded, setSessionModalOpen } from '../features/ui/uiSlice';
import { useBackHandler } from '../hooks/useBackHandler';
import { backNavigationService } from '../services/backNavigationService';
import { Song } from '../types/music';
import { getDominantColor } from '../utils/colorExtractor';
import { getNextSong } from '../utils/playlist';
import { fetchSongDetailsWithRetry } from '../services/favoriteRecoveryService';
import { classifyMediaError, recordPlaybackDiagnostic } from '../services/playbackDiagnostics';
import { acquirePlaybackOwnership } from '../services/playbackCoordinator';
import { recoverPlaybackAfterLifecycle } from '../services/playbackLifecycle';
import { showToast } from '../features/ui/uiSlice';
import { consumeListeningAttribution, endListeningSession, recordFavoriteInteraction, recordListeningPosition, setNextListeningAttribution, startListeningSession } from '../services/listeningEventStore';
import { getLocalTasteProfile, rankRecommendationCandidates } from '../services/recommendationTasteService';
import { downloadManager } from '../services/downloadManager';

const Player = ({ onShowMiniPlayer }: { onShowMiniPlayer?: () => void }) => {
    const dispatch = useAppDispatch();
    const dispatchPauseWithTrace = useCallback((reason: string) => {
        console.warn('[PlaybackTrace] Redux pause dispatched', {
            reason,
            songId: currentSongRef.current?.id,
            wasPlaying: isPlayingRef.current,
            stack: new Error('pauseMusic dispatch trace').stack,
        });
        dispatch(pauseMusic());
    }, [dispatch]);
    const [isDownloading, setIsDownloading] = useState(false);
    const [isVolumeVisible, setIsVolumeVisible] = useState(false);
    const [seekAnimation, setSeekAnimation] = useState<'forward' | 'backward' | null>(null);
    const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
    const moreMenuRef = useRef<HTMLDivElement>(null);

    // Register Player popup/menu with BackNavigationManager
    useBackHandler(isMoreMenuOpen, {
        id: 'desktop-player-more-menu',
        priority: backNavigationService.PRIORITY.NESTED_SHEET_OR_MENU,
        onBack: () => setIsMoreMenuOpen(false),
    });
    const {
        currentSong, isPlaying, songs, preferredQuality, isQueueOpen,
        isGaplessEnabled, crossfadeDuration, recommendations, isSongRadioEnabled,
        visualizerStyle, repeatMode, shuffle, playbackSpeed, sleepTimerMode, recommendationsCache,
        currentTime: savedCurrentTime, volume: reduxVolume, isMuted
    } = useAppSelector((state) => state.musicPlayer);

    const effectiveVolume = isMuted ? 0 : (typeof reduxVolume === 'number' && !isNaN(reduxVolume) ? reduxVolume : 0.7);
    // Playback position updates frequently; keep the latest value without making the source-loading effect rerun.
    const savedCurrentTimeRef = useRef(savedCurrentTime);
    savedCurrentTimeRef.current = savedCurrentTime;

    const { isLyricsOpen, isPlayerExpanded, isSessionModalOpen, theme: uiTheme } = useAppSelector((state) => state.ui);
    const { favorites, downloadedIds } = useAppSelector((state) => state.library);
    const { isCallActive, incomingCall } = useAppSelector((state) => state.friends);
    const wasPlayingBeforeCallRef = useRef<boolean>(false);
    const wasPlayingBeforeAudioFocusLossRef = useRef<boolean>(false);

    const pillRef = useRef<HTMLDivElement>(null);
    const [pillDimensions, setPillDimensions] = useState({ width: 0, height: 0 });

    useEffect(() => {
        const updateDimensions = () => {
            if (pillRef.current) {
                setPillDimensions({
                    width: pillRef.current.offsetWidth,
                    height: pillRef.current.offsetHeight
                });
            }
        };

        updateDimensions();
        window.addEventListener('resize', updateDimensions);
        // Observe changes to the element size
        const observer = new ResizeObserver(updateDimensions);
        if (pillRef.current) observer.observe(pillRef.current);

        return () => {
            window.removeEventListener('resize', updateDimensions);
            observer.disconnect();
        };
    }, [currentSong]);

    const [imageUrl, setImageUrl] = useState<string>('');
    const nativePositionRef = useRef(0);
    const nativeDurationRef = useRef(0);
    const isFavorite = favorites.some(s => s.id === currentSong?.id);
    const lastProcessedSongId = useRef<string | null>(null);
    const currentSongRef = useRef(currentSong);
    const songsRef = useRef(songs);
    useEffect(() => { currentSongRef.current = currentSong; }, [currentSong]);
    songsRef.current = songs;
    const isPlayingRef = useRef(isPlaying);
    isPlayingRef.current = isPlaying;
    const playbackSpeedRef = useRef(playbackSpeed);
    playbackSpeedRef.current = playbackSpeed;

    // Session analytics is local and best-effort; it never participates in playback decisions.
    const analyticsSongIdRef = useRef<string | null>(null);
    const radioQueuedSongIdsRef = useRef<Set<string>>(new Set());
    useEffect(() => {
        if (!isPlaying || !currentSong) {
            consumeListeningAttribution();
            endListeningSession('paused');
            analyticsSongIdRef.current = null;
            return;
        }
        if (analyticsSongIdRef.current && analyticsSongIdRef.current !== currentSong.id) {
            endListeningSession('track_changed');
        }
        startListeningSession(currentSong, playbackSpeedRef.current);
        analyticsSongIdRef.current = currentSong.id;
    }, [currentSong, isPlaying]);

    useEffect(() => () => endListeningSession('interrupted'), []);
    const playbackChannelRef = useRef<BroadcastChannel | null>(null);
    const playbackTabIdRef = useRef(`${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const streamRecoveryRef = useRef<{ songId: string; attempts: number }>({ songId: '', attempts: 0 });
    const streamRecoveryInFlightRef = useRef(false);
    const pendingStreamRecoveryRef = useRef<{ songId: string; position: number } | null>(null);

    const { broadcast, sendReaction, toggleCall, toggleMute, sendMessage, isInternalAction } = useSession();
    const { isJoined, isHost, reactions } = useAppSelector(state => state.session);

    // Coordinate playback between browser tabs. A newly-started session takes
    // ownership and asks other Vibe On tabs to pause, preventing doubled audio.
    useEffect(() => {
        // Native Android playback belongs to this app's WebView. Cross-tab
        // coordination can receive unrelated browser/PWA messages and must not
        // pause the native app's active audio session.
        if (Capacitor.isNativePlatform()) return;
        if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;

        const channel = new BroadcastChannel('vibeon-playback-v1');
        playbackChannelRef.current = channel;
        const handlePlaybackMessage = (event: MessageEvent<{ type?: string; sender?: string }>) => {
            if (
                event.data?.type === 'PLAYBACK_STARTED' &&
                event.data.sender !== playbackTabIdRef.current &&
                isPlayingRef.current
            ) {
                nativeMediaSession.cancelTransientResume();
                dispatchPauseWithTrace('Player pauseMusic dispatch site');
            }
        };

        channel.addEventListener('message', handlePlaybackMessage);
        return () => {
            channel.removeEventListener('message', handlePlaybackMessage);
            channel.close();
            if (playbackChannelRef.current === channel) playbackChannelRef.current = null;
        };
    }, [dispatch]);

    // Web Locks provides atomic playback ownership when supported. BroadcastChannel
    // remains the fallback and keeps non-owner tabs informed.
    useEffect(() => {
        // Web Locks only coordinate browser tabs. Android's native WebView must
        // not auto-pause because another browsing context owns this origin lock.
        if (Capacitor.isNativePlatform()) return;
        if (!isPlaying || typeof navigator === 'undefined' || !('locks' in navigator)) return;
        return acquirePlaybackOwnership(() => dispatchPauseWithTrace('Player pauseMusic dispatch site'));
    }, [isPlaying, dispatch]);

    useEffect(() => {
        if (!isPlaying || !currentSong) return;
        playbackChannelRef.current?.postMessage({
            type: 'PLAYBACK_STARTED',
            sender: playbackTabIdRef.current,
            songId: currentSong.id,
        });
    }, [isPlaying, currentSong?.id]);

    const currentBlobUrlsRef = useRef<{ audio?: string; image?: string }>({});
    const currentBlobSongIdRef = useRef<string | null>(null);
    const pendingAudioBlobRevokeRef = useRef<string[]>([]);
    const preloadBlobUrlRef = useRef<string | undefined>(undefined);
    const preloadSongIdRef = useRef<string | null>(null);
    const fadeIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const crossfadeIncomingAudioRef = useRef<HTMLAudioElement | null>(null);
    const crossfadeOutgoingAudioRef = useRef<HTMLAudioElement | null>(null);
    const crossfadeBaseVolumeRef = useRef(1);

    const revokeAudioBlob = useCallback(() => {
        if (currentBlobUrlsRef.current.audio) {
            URL.revokeObjectURL(currentBlobUrlsRef.current.audio);
            currentBlobUrlsRef.current.audio = undefined;
            currentBlobSongIdRef.current = null;
        }
        pendingAudioBlobRevokeRef.current.forEach((url) => URL.revokeObjectURL(url));
        pendingAudioBlobRevokeRef.current = [];
    }, []);

    const revokePreloadBlob = useCallback(() => {
        if (preloadBlobUrlRef.current) {
            URL.revokeObjectURL(preloadBlobUrlRef.current);
            preloadBlobUrlRef.current = undefined;
            preloadSongIdRef.current = null;
        }
    }, []);

    const revokeImageBlob = useCallback(() => {
        if (currentBlobUrlsRef.current.image) {
            URL.revokeObjectURL(currentBlobUrlsRef.current.image);
            currentBlobUrlsRef.current.image = undefined;
        }
    }, []);

    useEffect(() => {
        return () => {
            revokeAudioBlob();
            revokePreloadBlob();
            revokeImageBlob();
        };
    }, [revokeAudioBlob, revokePreloadBlob, revokeImageBlob]);

    // Dual buffer system
    const audioRefA = useRef<HTMLAudioElement>(new Audio());
    const audioRefB = useRef<HTMLAudioElement>(new Audio());
    const [isSourceWebAudioEligible, setIsSourceWebAudioEligible] = useState<boolean>(true);
    const [activeBuffer, setActiveBuffer] = useState<'A' | 'B'>('A');
    const [isCrossfading, setIsCrossfading] = useState(false);

    // Diagnostic listeners follow the current audio refs, including replacements.
    const diagnosticListenersRef = useRef<WeakMap<HTMLAudioElement, Array<{ eventName: string; handler: EventListener }>>>(new WeakMap());
    const attachDiagnosticListeners = useCallback((audio: HTMLAudioElement, index: number) => {
        if (diagnosticListenersRef.current.has(audio)) return;
        const eventNames = ['loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough', 'play', 'playing', 'pause', 'waiting', 'stalled', 'suspend', 'emptied', 'abort', 'error', 'ended', 'timeupdate'];
        let lastTimeupdateLogAt = 0;
        const listeners = eventNames.map((eventName) => {
            const handler: EventListener = () => {
                if (eventName === 'timeupdate') {
                    const now = Date.now();
                    if (now - lastTimeupdateLogAt < 5000) return;
                    lastTimeupdateLogAt = now;
                }
                const error = audio.error;
                console.info('[PlaybackTrace] media event', {
                    buffer: index === 0 ? 'A' : 'B', event: eventName,
                    songId: currentSongRef.current?.id, reduxIsPlaying: isPlayingRef.current,
                    paused: audio.paused, currentTime: Number.isFinite(audio.currentTime) ? Number(audio.currentTime.toFixed(2)) : null,
                    duration: Number.isFinite(audio.duration) ? Number(audio.duration.toFixed(2)) : null,
                    readyState: audio.readyState, networkState: audio.networkState,
                    errorCode: error?.code ?? null, errorMessage: error?.message || null,
                    sourceHost: (() => { try { return new URL(audio.currentSrc || audio.src, window.location.href).host; } catch { return 'unknown'; } })(),
                });
            };
            audio.addEventListener(eventName, handler);
            return { eventName, handler };
        });
        diagnosticListenersRef.current.set(audio, listeners);
    }, []);

    const detachDiagnosticListeners = useCallback((audio: HTMLAudioElement) => {
        const listeners = diagnosticListenersRef.current.get(audio);
        if (!listeners) return;
        listeners.forEach(({ eventName, handler }) => audio.removeEventListener(eventName, handler));
        diagnosticListenersRef.current.delete(audio);
    }, []);

    useEffect(() => {
        attachDiagnosticListeners(audioRefA.current, 0);
        attachDiagnosticListeners(audioRefB.current, 1);
        console.info('[PlaybackTrace] media listeners attached', { platform: Capacitor.getPlatform(), songId: currentSongRef.current?.id });
        return () => {
            detachDiagnosticListeners(audioRefA.current);
            detachDiagnosticListeners(audioRefB.current);
            console.info('[PlaybackTrace] media listeners detached', { songId: currentSongRef.current?.id });
        };
    }, [attachDiagnosticListeners, detachDiagnosticListeners]);

    useEffect(() => {
        console.info('[PlaybackTrace] Redux playback state', { songId: currentSong?.id, isPlaying, activeBuffer, preferredQuality, currentTime: savedCurrentTime });
    }, [currentSong?.id, isPlaying, activeBuffer, preferredQuality, savedCurrentTime]);

    const getActiveAudio = () => activeBuffer === 'A' ? audioRefA.current : audioRefB.current;
    const getInactiveAudio = () => activeBuffer === 'A' ? audioRefB.current : audioRefA.current;

    // Track attached listeners to guarantee clean replacement without leaks or timing gaps
    const attachedListenersRef = useRef<WeakMap<HTMLAudioElement, { timeupdate: () => void; ended: () => void }>>(new WeakMap());
    const currentListenersRef = useRef<{ timeupdate: () => void; ended: () => void } | null>(null);

    // Helper to bind listeners cleanly and idempotently
    const bindAudioListeners = useCallback((audio: HTMLAudioElement) => {
        const handlers = currentListenersRef.current;
        if (!audio || !handlers) return;

        // If this element already has listeners bound, detach them first
        const existing = attachedListenersRef.current.get(audio);
        if (existing) {
            audio.removeEventListener('timeupdate', existing.timeupdate);
            audio.removeEventListener('ended', existing.ended);
        }

        audio.addEventListener('timeupdate', handlers.timeupdate);
        audio.addEventListener('ended', handlers.ended);
        attachedListenersRef.current.set(audio, handlers);
    }, []);

    // Helper to unbind listeners
    const unbindAudioListeners = useCallback((audio: HTMLAudioElement) => {
        if (!audio) return;
        const existing = attachedListenersRef.current.get(audio);
        if (existing) {
            audio.removeEventListener('timeupdate', existing.timeupdate);
            audio.removeEventListener('ended', existing.ended);
            attachedListenersRef.current.delete(audio);
        }
    }, []);

    // Helper to configure audio element
    const configureAudioElement = useCallback((audio: HTMLAudioElement) => {
        // Android uses direct HTMLMediaElement output, not Web Audio capture.
        // Forcing CORS mode can reject otherwise playable CDN streams that do
        // not expose Access-Control-Allow-Origin.
        if (Capacitor.getPlatform() === 'android') {
            audio.removeAttribute('crossorigin');
        } else {
            audio.crossOrigin = 'anonymous';
        }
        audio.preload = 'auto';
        audio.preservesPitch = true;
        audio.playbackRate = playbackSpeed;
    }, [playbackSpeed]);

    useEffect(() => {
        [audioRefA.current, audioRefB.current].forEach(configureAudioElement);
    }, [configureAudioElement]);

    // Ensure audio element is Web-Audio ready or cleanly isolated for native playback
    const prepareAudioForSource = useCallback((buffer: 'A' | 'B', songUrl: string): HTMLAudioElement => {
        const audioRef = buffer === 'A' ? audioRefA : audioRefB;
        const currentAudio = audioRef.current;

        // Android WebView may suspend AudioContext when the app is backgrounded
        // or the screen is locked. A captured MediaElementAudioSourceNode cannot
        // reliably fall back to hardware HTML media output while suspended.
        // Keep Android on the direct HTMLMediaElement output path until Media3
        // owns playback and its queue natively.
        if (Capacitor.getPlatform() === 'android') {
            currentAudio.playbackRate = playbackSpeed;
            currentAudio.preservesPitch = true;
            return currentAudio;
        }

        const isEligible = isWebAudioEligibleSource(songUrl);

        if (isEligible) {
            // Eligible for Web Audio: initialize context and register element
            audioEngine.initContext();
            audioEngine.registerAudioElement(currentAudio);
            currentAudio.playbackRate = playbackSpeed;
            currentAudio.preservesPitch = true;
            return currentAudio;
        } else {
            // Ineligible for Web Audio (unverified or cross-origin without CORS)
            // If already captured by Web Audio, create a fresh un-captured HTMLAudioElement to prevent silent capture
            if (audioEngine.isElementCaptured(currentAudio)) {
                unbindAudioListeners(currentAudio);
                detachDiagnosticListeners(currentAudio);
                currentAudio.pause();
                currentAudio.removeAttribute('src');
                currentAudio.load();
                const freshAudio = new Audio();
                configureAudioElement(freshAudio);
                audioRef.current = freshAudio;
                attachDiagnosticListeners(freshAudio, buffer === 'A' ? 0 : 1);

                // If replacing the active buffer, bind listeners immediately
                if (buffer === activeBuffer) {
                    bindAudioListeners(freshAudio);
                }
                return freshAudio;
            }
            currentAudio.playbackRate = playbackSpeed;
            currentAudio.preservesPitch = true;
            return currentAudio;
        }
    }, [activeBuffer, attachDiagnosticListeners, bindAudioListeners, configureAudioElement, detachDiagnosticListeners, playbackSpeed, unbindAudioListeners]);

    // Synchronize playback speed across both audio buffers (accounting for temporary session drift correction)
    useEffect(() => {
        if (nativePlaybackService.isAvailable) {
            void nativePlaybackService.setPlaybackSpeed(playbackSpeed);
            return;
        }
        [audioRefA.current, audioRefB.current].forEach(audio => {
            if (audio) {
                audio.playbackRate = playbackSpeed;
                audio.preservesPitch = true;
            }
        });
    }, [playbackSpeed]);

    // Listen to session micro-rate adjustments for seamless drift alignment
    useEffect(() => {
        const handleRateAdjustment = (e: any) => {
            const effectiveSpeed = e.detail?.effectiveSpeed;
            if (effectiveSpeed && !isNaN(effectiveSpeed)) {
                if (nativePlaybackService.isAvailable) {
                    void nativePlaybackService.setPlaybackSpeed(effectiveSpeed);
                    return;
                }
                [audioRefA.current, audioRefB.current].forEach(audio => {
                    if (audio) {
                        audio.playbackRate = effectiveSpeed;
                        audio.preservesPitch = true;
                    }
                });
            }
        };

        window.addEventListener('session-rate-adjustment', handleRateAdjustment);
        return () => window.removeEventListener('session-rate-adjustment', handleRateAdjustment);
    }, []);

    const getSongUrl = useCallback(async (song: Song | null, isPreload = false) => {
        if (!song) return '';

        // Check if song is offline. Transfer a preloaded object URL to the active
        // slot when its track becomes current; never revoke a URL still in use.
        const offlineSong = await getOfflineSong(song.id);
        if (offlineSong?.audioBlob) {
            if (isPreload) {
                if (preloadSongIdRef.current === song.id && preloadBlobUrlRef.current) {
                    return preloadBlobUrlRef.current;
                }
                revokePreloadBlob();
                const url = URL.createObjectURL(offlineSong.audioBlob);
                preloadBlobUrlRef.current = url;
                preloadSongIdRef.current = song.id;
                return url;
            }

            if (preloadSongIdRef.current === song.id && preloadBlobUrlRef.current) {
                const previousUrl = currentBlobUrlsRef.current.audio;
                if (previousUrl && previousUrl !== preloadBlobUrlRef.current) {
                    pendingAudioBlobRevokeRef.current.push(previousUrl);
                }
                currentBlobUrlsRef.current.audio = preloadBlobUrlRef.current;
                currentBlobSongIdRef.current = song.id;
                preloadBlobUrlRef.current = undefined;
                preloadSongIdRef.current = null;
                return currentBlobUrlsRef.current.audio;
            }

            if (currentBlobSongIdRef.current === song.id && currentBlobUrlsRef.current.audio) {
                return currentBlobUrlsRef.current.audio;
            }

            const previousUrl = currentBlobUrlsRef.current.audio;
            const url = URL.createObjectURL(offlineSong.audioBlob);
            if (previousUrl && previousUrl !== url) pendingAudioBlobRevokeRef.current.push(previousUrl);
            currentBlobUrlsRef.current.audio = url;
            currentBlobSongIdRef.current = song.id;
            return url;
        }

        if (isPreload) {
            if (preloadSongIdRef.current !== song.id) revokePreloadBlob();
        }

        const resolveCandidate = (value: Song['music'] | Song['downloadUrl']): string => {
            if (typeof value === 'string') return value.trim();
            if (!Array.isArray(value) || value.length === 0) return '';
            const preferred = value.find((item) => item?.quality === preferredQuality && typeof item.url === 'string' && item.url.trim());
            const fallback = value.find((item) => typeof item?.url === 'string' && item.url.trim());
            return (preferred || fallback)?.url?.trim() || '';
        };

        // Some API responses contain an empty/partial music array but a valid
        // downloadUrl. Do not let a truthy empty array hide the fallback source.
        const musicUrl = resolveCandidate(song.music);
        const downloadUrl = resolveCandidate(song.downloadUrl);
        const songUrl = musicUrl || downloadUrl;
        if (!songUrl) {
            console.warn('[Player] No playable audio URL found for song:', {
                songId: song.id,
                preferredQuality,
                musicFormat: Array.isArray(song.music) ? song.music.map((item) => item?.quality) : typeof song.music,
                downloadFormat: Array.isArray(song.downloadUrl) ? song.downloadUrl.map((item) => item?.quality) : typeof song.downloadUrl,
            });
            return '';
        }

        try {
            const parsed = new URL(songUrl, window.location.href);
            console.info('[Player] Audio source resolved:', {
                songId: song.id,
                source: musicUrl ? 'music' : 'downloadUrl',
                protocol: parsed.protocol,
                host: parsed.host || 'local',
                preferredQuality,
            });
        } catch {
            console.warn('[Player] Audio source URL is malformed:', { songId: song.id });
            return '';
        }
        return songUrl;
    }, [preferredQuality, revokeAudioBlob, revokePreloadBlob]);

    const playNextInQueue = useCallback((isManual = true) => {
        if (isManual) {
            setNextListeningAttribution('queue', 'intentional');
            endListeningSession('skipped');
        } else {
            const currentIndex = songs.findIndex((song) => song.id === currentSongRef.current?.id);
            const nextSong = currentIndex >= 0 ? songs[currentIndex + 1] : undefined;
            if (nextSong && radioQueuedSongIdsRef.current.delete(String(nextSong.id))) {
                setNextListeningAttribution('radio', 'autoplay');
            }
        }
        if (!isManual && repeatMode === 'one') {
            const activeAudio = getActiveAudio();
            activeAudio.currentTime = 0;
            console.info('[PlaybackTrace] play() invoked from isPlaying effect', { songId: currentSongRef.current?.id, buffer: activeBuffer, paused: activeAudio.paused, readyState: activeAudio.readyState, networkState: activeAudio.networkState });
            activeAudio.play().then(() => console.info('[PlaybackTrace] state-effect play() resolved', { songId: currentSongRef.current?.id, paused: activeAudio.paused, currentTime: activeAudio.currentTime })).catch(e => console.error('[PlaybackTrace] state-effect play() rejected', { songId: currentSongRef.current?.id, name: e?.name, message: e?.message, paused: activeAudio.paused, readyState: activeAudio.readyState, networkState: activeAudio.networkState }));
            return;
        }

        if (!isManual && isGaplessEnabled && !isCrossfading) {
            // Logic for end of queue without repeat is handled in timeupdate
            return;
        }

        dispatch(nextSong({ isManual }));
    }, [dispatch, isGaplessEnabled, isCrossfading, repeatMode, shuffle, songs]);

    const prevSong = useCallback(() => {
        dispatch(prevSongAction());
    }, [dispatch]);

    // Media3 owns Android's queue so automatic transitions continue while the
    // WebView is suspended by the OS.
    const nativeQueueSignatureRef = useRef('');
    const buildNativeQueue = useCallback(() => {
        const queueSongs = currentSong && !songs.some((song) => song.id === currentSong.id) ? [currentSong, ...songs] : songs;
        return queueSongs.map((song) => {
            const resolve = (value: Song['music'] | Song['downloadUrl']): string => {
                if (typeof value === 'string') return value.trim();
                if (!Array.isArray(value)) return '';
                return (value.find((item) => item?.quality === preferredQuality && item.url?.trim())
                    || value.find((item) => item?.url?.trim()))?.url?.trim() || '';
            };
            const uri = resolve(song.music) || resolve(song.downloadUrl);
            const artworkUri = typeof song.image === 'string' ? song.image : song.image?.[song.image.length - 1]?.url;
            return uri ? { uri, mediaId: song.id, title: song.name || 'Vibe On', artist: song.primaryArtists || '', artworkUri } : null;
        }).filter((item): item is NonNullable<typeof item> => Boolean(item));
    }, [currentSong, songs, preferredQuality]);

    useEffect(() => {
        if (!nativePlaybackService.isAvailable || !currentSong) return;
        const items = buildNativeQueue();
        if (!items.some((item) => item.mediaId === currentSong.id)) return;
        const signature = JSON.stringify({ ids: items.map((item) => item.mediaId), repeatMode, shuffle, currentId: currentSong.id });
        if (signature === nativeQueueSignatureRef.current) return;
        let cancelled = false;
        void (async () => {
            const state = await nativePlaybackService.getPlaybackState();
            if (cancelled || !state || state.mediaId !== currentSong.id) return;
            await nativePlaybackService.setQueue({ items, repeatMode, shuffle });
            if (!cancelled) nativeQueueSignatureRef.current = signature;
        })().catch((error) => console.warn('[Player] Could not synchronize Android queue:', error));
        return () => { cancelled = true; };
    }, [buildNativeQueue, currentSong?.id, repeatMode, shuffle]);

    useEffect(() => {
        if (!nativePlaybackService.isAvailable) return;
        let disposed = false;
        let listener: { remove: () => Promise<void> } | null = null;
        nativePlaybackService.addMediaItemTransitionListener(({ mediaId }) => {
            if (disposed || !mediaId || mediaId === currentSongRef.current?.id) return;
            const next = songs.find((song) => song.id === mediaId);
            if (next) {
                const nativeItem = buildNativeQueue().find((item) => item.mediaId === mediaId);
                if (nativeItem) lastNativeSourceRef.current = { songId: mediaId, url: nativeItem.uri };
                console.info('[PlaybackTrace] Native Media3 queue advanced', { from: currentSongRef.current?.id, to: mediaId });
                dispatch(playMusic({ ...next, forcePlay: true }));
            }
        }).then((handle) => {
            if (!handle) return;
            if (disposed) void handle.remove();
            else listener = handle;
        }).catch((error) => console.warn('[Player] Native queue transition listener unavailable:', error));
        return () => { disposed = true; if (listener) void listener.remove(); };
    }, [buildNativeQueue, dispatch, songs]);

    // Android notification actions are routed through the same Redux queue logic as in-app controls.
    useEffect(() => {
        if (!nativePlaybackService.isAvailable) return;
        let disposed = false;
        let listener: { remove: () => Promise<void> } | null = null;
        nativePlaybackService.addNextTrackListener(() => {
            if (disposed) return;
            console.info('[PlaybackTrace] Next track requested from Android media notification', {
                currentSongId: currentSongRef.current?.id,
            });
            playNextInQueue(true);
        }).then((handle) => {
            if (!handle) return;
            if (disposed) void handle.remove();
            else listener = handle;
        }).catch((error) => console.warn('[Player] Android notification next action unavailable:', error));
        return () => {
            disposed = true;
            if (listener) void listener.remove();
        };
    }, [playNextInQueue]);

    // Handle Metadata, Recommendations & Theme
    useEffect(() => {
        if (currentSong) {
            setImageUrl(''); // Clear current image to avoid double-processing with old image
            // Resolve Image URL (Offline first)
            getOfflineSong(currentSong.id).then(offlineSong => {
                let url = '';
                if (offlineSong?.imageBlob) {
                    revokeImageBlob();
                    url = URL.createObjectURL(offlineSong.imageBlob);
                    currentBlobUrlsRef.current.image = url;
                } else {
                    url = typeof currentSong.image === 'string'
                        ? currentSong.image
                        : currentSong.image?.[currentSong.image?.length - 1]?.url || '';
                }
                setImageUrl(url);
            });
        }
    }, [currentSong?.id, revokeImageBlob]);

    useEffect(() => {
        if (currentSong) {
            // Update Theme Color if image is available
            if (imageUrl) {
                getDominantColor(imageUrl).then(color => {
                    if (uiTheme?.accentColor !== color) {
                        dispatch(setAccentColor(color));
                    }
                });
            }
        }
    }, [currentSong?.id, imageUrl, dispatch]);

    useEffect(() => {
        if (currentSong && currentSong.id !== lastProcessedSongId.current) {
            lastProcessedSongId.current = currentSong.id;

            // Update Theme Color & Media Session when image is ready (or if it's already there)
            // But we fetch suggestions strictly once based on ID
            const cached = recommendationsCache[currentSong.id];
            const oneHour = 60 * 60 * 1000;
            const isCacheValid = cached && (Date.now() - cached.timestamp < oneHour);

            const handleLoadedRecommendations = (songsList: Song[]) => {
                // Ignore late responses and rank only after local listening evidence is available.
                const applyProfile = (profile: Awaited<ReturnType<typeof getLocalTasteProfile>> | null) => {
                    if (currentSongRef.current?.id !== currentSong.id) return;
                    const rankedSongs = rankRecommendationCandidates(songsList, profile);
                    dispatch(setRecommendations({ songId: currentSong.id, recommendations: rankedSongs }));

                    // Song Radio replenishment remains automatic, but its queued tracks
                    // now carry explicit radio/autoplay attribution when actually played.
                    if (isSongRadioEnabled && rankedSongs.length > 0) {
                        const currentSongs = songsRef.current;
                        const currentIndex = currentSongs.findIndex((s) => s.id === currentSong.id);
                        const remainingInQueue = currentIndex === -1 ? 0 : currentSongs.length - 1 - currentIndex;
                        if (remainingInQueue <= 1) {
                            const existingIds = new Set(currentSongs.map((s) => s.id));
                            const kindredSongs = rankedSongs
                                .filter((song) => !existingIds.has(song.id))
                                .slice(0, 5);
                            kindredSongs.forEach((song) => {
                                radioQueuedSongIdsRef.current.add(String(song.id));
                                dispatch(addToQueue(song));
                            });
                        }
                    }
                };

                void getLocalTasteProfile().then(applyProfile).catch(() => applyProfile(null));
            };

            if (isCacheValid) {
                handleLoadedRecommendations(cached.songs);
            } else {
                musicApiService.fetchWithFallback(
                    `/api/songs/${encodeURIComponent(currentSong.id)}/suggestions`,
                    {},
                    `recommendations:${currentSong.id}`
                ).then(({ data }) => {
                    if (data.status === 'SUCCESS' && data.data) {
                        handleLoadedRecommendations(data.data);
                    }
                }).catch(err => console.error('Error fetching recommendations:', err));
            }
        }

        if (currentSong && !nativePlaybackService.isAvailable) {
            nativeMediaSession.updateMetadata(currentSong, imageUrl);
            nativeMediaSession.registerCallbacks({
                onPlay: () => {
                    nativeMediaSession.cancelTransientResume();
                    wasPlayingBeforeAudioFocusLossRef.current = false;
                    dispatch(playMusic({ ...currentSong, forcePlay: true }));
                },
                onPause: () => {
                    nativeMediaSession.cancelTransientResume();
                    wasPlayingBeforeAudioFocusLossRef.current = false;
                    dispatchPauseWithTrace('Player pauseMusic dispatch site');
                },
                onNext: () => {
                    nativeMediaSession.cancelTransientResume();
                    playNextInQueue(true);
                },
                onPrevious: () => {
                    nativeMediaSession.cancelTransientResume();
                    prevSong();
                },
                onSeek: (seconds) => handleSeek(seconds),
                onHeadphonesDisconnected: () => {
                    nativeMediaSession.cancelTransientResume();
                    wasPlayingBeforeAudioFocusLossRef.current = false;
                    dispatchPauseWithTrace('Player pauseMusic dispatch site');
                },
                onAudioFocusLost: () => {
                    if (isPlayingRef.current) {
                        wasPlayingBeforeAudioFocusLossRef.current = true;
                        dispatchPauseWithTrace('Player pauseMusic dispatch site');
                    }
                },
                onAudioFocusGained: () => {
                    if (wasPlayingBeforeAudioFocusLossRef.current && currentSongRef.current) {
                        wasPlayingBeforeAudioFocusLossRef.current = false;
                        dispatch(playMusic({ ...currentSongRef.current, forcePlay: true }));
                    }
                },
            });
        }
    }, [currentSong, dispatch, imageUrl, prevSong, playNextInQueue, recommendationsCache, uiTheme.accentColor, songs, isSongRadioEnabled]);

    // Reflect lock-screen/headset/system playback changes back into Redux so the
    // React controls remain consistent with the native ExoPlayer session.
    useEffect(() => {
        if (!nativePlaybackService.isAvailable) return;
        let disposed = false;
        const listeners: Array<{ remove: () => Promise<void> }> = [];
        const register = (promise: Promise<{ remove: () => Promise<void> } | null>) => {
            promise.then((handle) => {
                if (!handle) return;
                if (disposed) void handle.remove();
                else listeners.push(handle);
            }).catch((error) => console.warn('[Player] Media3 listener unavailable:', error));
        };
        register(nativePlaybackService.addPlaybackIntentListener(({ mediaId, playWhenReady, audioFocusLoss, changeReason, changeReasonName }) => {
            if (disposed || !isCurrentNativeTrackEvent(mediaId, currentSongRef.current?.id)) return;
            // Ignore acknowledgements of app-issued commands. A differing native
            // intent (for example, a notification/headset action) still flows to Redux.
            if (nativePlaybackService.isExpectedPlaybackIntent(playWhenReady)) return;

            console.info('[PlaybackTrace] Media3 playback intent changed', {
                songId: currentSongRef.current?.id,
                playWhenReady,
                audioFocusLoss,
                changeReason,
                changeReasonName,
            });

            // Media3 can report isPlaying=false while a new item is buffering.
            // playWhenReady is the user's/system's playback intent and remains true
            // during that transition, so only this signal may pause Redux playback.
            if (!playWhenReady) {
                if (audioFocusLoss && isPlayingRef.current) {
                    wasPlayingBeforeAudioFocusLossRef.current = true;
                }
                if (isPlayingRef.current) {
                    dispatchPauseWithTrace(audioFocusLoss
                        ? 'Media3 audio focus lost'
                        : 'Media3 playback intent paused');
                }
                return;
            }

            if (wasPlayingBeforeAudioFocusLossRef.current) {
                wasPlayingBeforeAudioFocusLossRef.current = false;
                if (isCallActive || incomingCall) {
                    wasPlayingBeforeCallRef.current = true;
                } else if (currentSongRef.current && !isPlayingRef.current) {
                    dispatch(playMusic({ ...currentSongRef.current, forcePlay: true }));
                }
                return;
            }

            if (currentSongRef.current && !isPlayingRef.current) {
                dispatch(playMusic({ ...currentSongRef.current, forcePlay: true }));
            }
        }));
        register(nativePlaybackService.addPlaybackChangedListener(({ mediaId, isPlaying: nativeIsPlaying }) => {
            if (disposed || !isCurrentNativeTrackEvent(mediaId, currentSongRef.current?.id)) return;
            // isPlaying is an actual-rendering signal, not a pause command. It is
            // false during BUFFERING/READY transitions even when playWhenReady=true.
            // Use it only to reconcile a positive start; never pause Redux from it.
            if (!disposed && nativeIsPlaying && !isPlayingRef.current && currentSongRef.current) {
                dispatch(playMusic({ ...currentSongRef.current, forcePlay: true }));
            }
        }));
        return () => {
            disposed = true;
            listeners.forEach((handle) => { void handle.remove(); });
        };
    }, [dispatch, isCallActive, incomingCall]);

    // Sync playback state and ensure Android promotes the app to its mediaPlayback
    // foreground service before the user can lock the screen.
    useEffect(() => {
        let cancelled = false;

        if (nativePlaybackService.isAvailable) return;
        nativeMediaSession.updatePlaybackState(isPlaying).then((accepted) => {
            if (!accepted && isPlaying && !cancelled) {
                console.warn('[Player] Native playback could not acquire media audio focus; pausing playback.');
                dispatchPauseWithTrace('Player pauseMusic dispatch site');
            }
        }).catch((error) => {
            console.warn('[Player] Failed to synchronize native playback state:', error);
        });

        return () => {
            cancelled = true;
        };
    }, [isPlaying, dispatch]);

    // Refresh the system seek position when the active buffer or track changes.
    useEffect(() => {
        if (nativePlaybackService.isAvailable) return;
        const activeAudio = getActiveAudio();
        if (activeAudio && Number.isFinite(activeAudio.duration)) {
            nativeMediaSession.updatePositionState(
                activeAudio.duration || 0,
                activeAudio.currentTime || 0,
                activeAudio.playbackRate || 1
            );
        }
    }, [activeBuffer, currentSong?.id]);

    // Audio focus management during Voice & Video Calls:
    // When an incoming call arrives or a direct call is active, pause music cleanly.
    // When the call ends, resume music ONLY if it was playing before the call started.
    useEffect(() => {
        const inCallOrRinging = isCallActive || Boolean(incomingCall);

        if (inCallOrRinging) {
            // Audio-focus loss can pause music before this effect observes the incoming call.
            // Transfer that intent to the call lifecycle so music resumes after the call ends.
            if (isPlaying || wasPlayingBeforeAudioFocusLossRef.current) {
                wasPlayingBeforeCallRef.current = true;
                wasPlayingBeforeAudioFocusLossRef.current = false;
                nativeMediaSession.cancelTransientResume();
            }
            if (isPlaying) {
                dispatchPauseWithTrace('Player pauseMusic dispatch site');
            }
        } else {
            if (wasPlayingBeforeCallRef.current) {
                wasPlayingBeforeCallRef.current = false;
                if (currentSongRef.current) {
                    dispatch(playMusic({ ...currentSongRef.current, forcePlay: true }));
                }
            }
        }
    }, [isCallActive, incomingCall, isPlaying, dispatch]);

    // Android background & screen-lock playback preservation.
    // The Capgo MediaSession plugin starts the native mediaPlayback foreground service
    // when playback becomes active. Keep the Web Audio graph and active media element
    // synchronized with the native app lifecycle as the WebView backgrounds/foregrounds.
    useEffect(() => {
        if (nativePlaybackService.isAvailable) return;
        let disposed = false;
        let appStateHandle: { remove: () => Promise<void> } | null = null;

        const recoverPlayback = async (isActive: boolean) => {
            if (!isPlayingRef.current) return;

            const activeAudio = getActiveAudio();
            const context = audioEngine.getAudioContext();

            try {
                // Android can suspend Web Audio after the initial background transition.
                // Retry on app resume, document visibility changes, and AudioContext state changes.
                const recovery = await recoverPlaybackAfterLifecycle({
                    isPlaying: isPlayingRef.current,
                    audio: activeAudio,
                    audioContextState: context?.state,
                    resumeAudioContext: () => audioEngine.resume(),
                });
                if (!recovery.audioContextResumed && audioEngine.isElementCaptured(activeAudio)) {
                    console.warn('[Player] Captured Web Audio element remains suspended; background audio may be unavailable until the app is resumed.');
                }
            } catch (error) {
                console.warn(
                    `[Player] ${isActive ? 'Foreground' : 'Background'} playback recovery failed:`,
                    error
                );
            }
        };

        const context = audioEngine.getAudioContext();
        const handleAudioContextStateChange = () => {
            if (isPlayingRef.current && context?.state === 'suspended') {
                void recoverPlayback(false);
            }
        };
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') void recoverPlayback(true);
        };
        context?.addEventListener('statechange', handleAudioContextStateChange);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        CapApp.addListener('appStateChange', ({ isActive }) => {
            void recoverPlayback(isActive);
        }).then((handle) => {
            if (disposed) {
                void handle.remove();
            } else {
                appStateHandle = handle;
            }
        }).catch((error) => {
            console.warn('[Player] Could not register app lifecycle listener:', error);
        });

        return () => {
            disposed = true;
            context?.removeEventListener('statechange', handleAudioContextStateChange);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            if (appStateHandle) {
                void appStateHandle.remove();
                appStateHandle = null;
            }
        };
    }, [isPlaying, activeBuffer]);

    // Session Seek Listener
    useEffect(() => {
        const handleSessionSeek = (e: any) => {
            const { time, songId } = e.detail;
            // Only seek if we are on the same song
            if (!songId || songId === currentSongRef.current?.id) {
                handleSeek(time);
            }
        };
        window.addEventListener('session-seek', handleSessionSeek);
        return () => window.removeEventListener('session-seek', handleSessionSeek);
    }, []);

    // Broadcast state changes if Host
    useEffect(() => {
        if (isHost && isJoined && !isInternalAction.current) {
            if (isPlaying) {
                broadcast('play', { song: currentSong });
            } else {
                broadcast('pause', {});
            }
        }
    }, [isPlaying, currentSong?.id, isHost, isJoined, broadcast]);

    // Restore Saved Playback Position on initial mount
    const isInitialPositionRestoredRef = useRef(false);
    const restoredSongIdRef = useRef<string | null>(null);
    // Null on a fresh WebView mount: lets us adopt an already-running Media3 item.
    // Within the same mount, a changed URL (e.g. quality switch) still reloads it.
    const lastNativeSourceRef = useRef<{ songId: string; url: string } | null>(null);

    // Monotonically increasing generation counters to guard against out-of-order promise resolutions
    const activePlaybackRequestIdRef = useRef<number>(0);
    const crossfadeRequestIdRef = useRef<number>(0);

    // Cancel an in-flight fade when its source track is replaced or Player unmounts.
    useEffect(() => {
        return () => {
            crossfadeRequestIdRef.current += 1;
            if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
            fadeIntervalRef.current = null;
            crossfadeIncomingAudioRef.current?.pause();
            crossfadeIncomingAudioRef.current = null;
            if (crossfadeOutgoingAudioRef.current) {
                crossfadeOutgoingAudioRef.current.volume = crossfadeBaseVolumeRef.current;
            }
            crossfadeOutgoingAudioRef.current = null;
        };
    }, [currentSong?.id]);

    // A user pause must cancel an in-progress fade. Otherwise the interval can
    // finish after pause and dispatch playMusic(forcePlay), unexpectedly resuming audio.
    useEffect(() => {
        if (isPlaying || !isCrossfading) return;

        crossfadeRequestIdRef.current += 1;
        if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
        fadeIntervalRef.current = null;
        crossfadeIncomingAudioRef.current?.pause();
        crossfadeIncomingAudioRef.current = null;
        if (crossfadeOutgoingAudioRef.current) {
            crossfadeOutgoingAudioRef.current.volume = crossfadeBaseVolumeRef.current;
        }
        crossfadeOutgoingAudioRef.current = null;
        setIsCrossfading(false);
    }, [isPlaying, isCrossfading]);

    // Handle Playback State
    useEffect(() => {
        const activeAudio = getActiveAudio();
        const targetSong = currentSong;
        const targetSongId = targetSong?.id;
        const currentRequestId = ++activePlaybackRequestIdRef.current;
        console.info('[PlaybackTrace] source effect started', { requestId: currentRequestId, songId: targetSongId, isPlaying, activeBuffer, preferredQuality, musicPresent: Boolean(targetSong?.music), downloadUrlPresent: Boolean(targetSong?.downloadUrl) });

        getSongUrl(targetSong).then(songUrl => {
            // Check generation token and current song ID before mutating state
            if (activePlaybackRequestIdRef.current !== currentRequestId) return;
            if (currentSongRef.current?.id !== targetSongId) return;

            // Never leave the previous track attached when the selected track has
            // no usable URL. Otherwise the playback-state effect can replay stale audio.
            if (targetSong && !songUrl) {
                activeAudio.pause();
                activeAudio.removeAttribute('src');
                activeAudio.load();
                dispatchPauseWithTrace('Player pauseMusic dispatch site');
                dispatch(showToast({ message: 'This track has no playable audio source. Please try another track.', type: 'error' }));
                return;
            }

            if (nativePlaybackService.isAvailable) {
                if (!songUrl) {
                    dispatchPauseWithTrace('Player pauseMusic dispatch site');
                    return;
                }

                void (async () => {
                    // The MediaSession service survives Activity/WebView recreation.
                    // Replacing its current item on remount resets ExoPlayer to 0,
                    // even when it is already playing the exact same track.
                    const nativeState = await nativePlaybackService.getPlaybackState();
                    if (currentSongRef.current?.id !== targetSongId) return;

                    const sameNativeTrack = nativeState?.mediaId === targetSongId &&
                        (nativeState.playbackState === 2 || nativeState.playbackState === 3);
                    const canReuseNativeTrack = !lastNativeSourceRef.current ||
                        (lastNativeSourceRef.current.songId === targetSongId &&
                            lastNativeSourceRef.current.url === songUrl);

                    if (sameNativeTrack && canReuseNativeTrack) {
                        const position = Math.max(0, nativeState.positionMs / 1000);
                        savePlaybackCheckpoint(targetSongId, position);
                        dispatch(setCurrentTime(position));
                        isInitialPositionRestoredRef.current = true;
                        restoredSongIdRef.current = targetSongId || null;
                        lastNativeSourceRef.current = { songId: targetSongId || '', url: songUrl };
                        console.info('[PlaybackTrace] Reusing existing Media3 item after WebView mount', {
                            songId: targetSongId,
                            position,
                            isPlaying: nativeState.isPlaying,
                        });
                        await nativePlaybackService.syncPlaybackIntent(isPlayingRef.current);
                        return;
                    }

                    await nativePlaybackService.setMediaItem({
                        uri: songUrl,
                        mediaId: targetSongId || songUrl,
                        title: targetSong?.name || 'Vibe On',
                        artist: targetSong?.primaryArtists || '',
                        artworkUri: typeof targetSong?.image === 'string' ? targetSong.image : undefined,
                    });
                    if (currentSongRef.current?.id !== targetSongId) return;
                    const nativeItems = buildNativeQueue();
                    if (nativeItems.some((item) => item.mediaId === targetSongId)) {
                        await nativePlaybackService.setQueue({ items: nativeItems, repeatMode, shuffle });
                        nativeQueueSignatureRef.current = JSON.stringify({
                            ids: nativeItems.map((item) => item.mediaId), repeatMode, shuffle, currentId: targetSongId,
                        });
                    }
                    lastNativeSourceRef.current = { songId: targetSongId || '', url: songUrl };
                    const pendingRecovery = pendingStreamRecoveryRef.current;
                    const resumeAt = pendingRecovery?.songId === targetSongId
                        ? pendingRecovery.position
                        : (!isInitialPositionRestoredRef.current ? savedCurrentTimeRef.current : 0);
                    if (resumeAt > 0) {
                        await nativePlaybackService.seekTo(resumeAt);
                        isInitialPositionRestoredRef.current = true;
                        restoredSongIdRef.current = targetSongId || null;
                        if (pendingRecovery?.songId === targetSongId) pendingStreamRecoveryRef.current = null;
                    }
                    if (currentSongRef.current?.id !== targetSongId) return;
                    return nativePlaybackService.syncPlaybackIntent(isPlayingRef.current);
                })().catch((error) => {
                    console.warn('[Player] Media3 could not load the selected track:', error);
                    dispatchPauseWithTrace('Player pauseMusic dispatch site');
                });
                return;
            }

            const isEligible = isWebAudioEligibleSource(songUrl);
            setIsSourceWebAudioEligible(isEligible);

            const resolvedAudio = prepareAudioForSource(activeBuffer, songUrl);
            const previousPosition = getPlaybackPositionSnapshot();
            const isSameTrack = Boolean(targetSongId && previousPosition.songId === targetSongId);
            publishPlaybackPosition({
                songId: targetSongId || null,
                // A newly selected track must not inherit the previous track's time
                // while its new source is still being assigned/loaded.
                position: isSameTrack ? resolvedAudio.currentTime || 0 : 0,
                duration: isSameTrack ? resolvedAudio.duration || 0 : 0,
                playbackRate: resolvedAudio.playbackRate || 1,
            }, true);

            // Double check generation after potential element preparation
            if (activePlaybackRequestIdRef.current !== currentRequestId) return;

            if (songUrl && resolvedAudio.src !== songUrl) {
                console.info('[PlaybackTrace] assigning source', { requestId: currentRequestId, songId: targetSongId, buffer: activeBuffer, host: (() => { try { return new URL(songUrl).host; } catch { return 'unknown'; } })() });
                resolvedAudio.src = songUrl;
                setIsCrossfading(false);

                const pendingRecovery = pendingStreamRecoveryRef.current;
                if (pendingRecovery?.songId === targetSongId) {
                    const restoreRecoveredPosition = () => {
                        if (currentSongRef.current?.id !== targetSongId) {
                            pendingStreamRecoveryRef.current = null;
                            return;
                        }
                        const duration = resolvedAudio.duration;
                        const position = Number.isFinite(duration) && duration > 0
                            ? Math.min(pendingRecovery.position, duration)
                            : pendingRecovery.position;
                        try {
                            resolvedAudio.currentTime = Math.max(0, position);
                        } catch {
                            // Some streaming sources reject seeks until they become seekable.
                        }
                        pendingStreamRecoveryRef.current = null;
                    };
                    resolvedAudio.addEventListener('loadedmetadata', restoreRecoveredPosition, { once: true });
                }

                // Restore position only once for the re-hydrated initial song
                if (!isInitialPositionRestoredRef.current && savedCurrentTime > 0 && targetSongId) {
                    restoredSongIdRef.current = targetSongId;
                    const onLoadedMetadata = () => {
                        if (currentSongRef.current?.id === targetSongId && restoredSongIdRef.current === targetSongId) {
                            if (savedCurrentTime < (resolvedAudio.duration || Infinity)) {
                                resolvedAudio.currentTime = savedCurrentTime;
                                publishPlaybackPosition({ songId: targetSongId, position: savedCurrentTime, duration: resolvedAudio.duration, playbackRate: resolvedAudio.playbackRate }, true);
                            }
                        }
                    };
                    resolvedAudio.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
                    isInitialPositionRestoredRef.current = true;
                }
            }

            // Flush deferred Blob URL revocations even when the inactive buffer was
            // already preloaded with this source before it became the active buffer.
            if (songUrl) {
                if (songUrl.startsWith('blob:')) {
                    pendingAudioBlobRevokeRef.current.forEach((url) => {
                        if (url !== songUrl) URL.revokeObjectURL(url);
                    });
                    pendingAudioBlobRevokeRef.current = [];
                } else {
                    revokeAudioBlob();
                }
            }

            // Source resolution is asynchronous; use the latest Redux intent rather
            // than the isPlaying value captured when this effect first started.
            const shouldPlay = isPlayingRef.current;
            if (shouldPlay) {
                console.info('[PlaybackTrace] play() invoked from source effect', { requestId: currentRequestId, songId: targetSongId, buffer: activeBuffer, paused: resolvedAudio.paused, readyState: resolvedAudio.readyState, networkState: resolvedAudio.networkState });
                resolvedAudio.play().then(() => console.info('[PlaybackTrace] source-effect play() resolved', { requestId: currentRequestId, songId: targetSongId, paused: resolvedAudio.paused, currentTime: resolvedAudio.currentTime, readyState: resolvedAudio.readyState })).catch((error: DOMException) => {
                    console.error('[PlaybackTrace] source-effect play() rejected', { requestId: currentRequestId, songId: targetSongId, name: error?.name, message: error?.message, paused: resolvedAudio.paused, readyState: resolvedAudio.readyState, networkState: resolvedAudio.networkState });
                    if (error?.name === 'NotAllowedError' && currentSongRef.current?.id === targetSongId) {
                        dispatchPauseWithTrace('Player pauseMusic dispatch site');
                    } else if (error?.name !== 'AbortError') {
                        console.warn('[Player] Playback start failed:', error);
                    }
                });
            } else {
                resolvedAudio.pause();
                getInactiveAudio().pause();
            }
        }).catch((error) => {
            if (activePlaybackRequestIdRef.current !== currentRequestId) return;
            console.warn('[Player] Could not resolve the current audio source:', error);
            dispatchPauseWithTrace('Player pauseMusic dispatch site');
        });
    }, [currentSong?.id, currentSong?.music, currentSong?.downloadUrl, preferredQuality, activeBuffer, getSongUrl, prepareAudioForSource, revokeAudioBlob, dispatch, buildNativeQueue, repeatMode, shuffle]);

    // Recover an expired or failed online stream using fresh provider song details.
    useEffect(() => {
        if (nativePlaybackService.isAvailable) return;
        const audio = getActiveAudio();
        const handleMediaError = async () => {
            const song = currentSongRef.current;
            if (!isPlaying || !song || !audio.src || audio.src.startsWith('blob:')) return;
            const mediaError = audio.error;
            const failedSource = audio.currentSrc || audio.src;
            let failedSourceHost = 'unavailable';
            try { failedSourceHost = new URL(failedSource, window.location.href).host || 'local'; } catch { /* Keep host unavailable. */ }
            console.error('[Player] HTML media element error:', {
                songId: song.id,
                mediaErrorCode: mediaError?.code ?? null,
                mediaErrorMessage: mediaError?.message || 'Unknown media error',
                sourceHost: failedSourceHost,
                readyState: audio.readyState,
                networkState: audio.networkState,
            });
            const failureKind = classifyMediaError(mediaError);
            if (!failureKind || failureKind === 'aborted') return;

            if (streamRecoveryRef.current.songId !== song.id) {
                streamRecoveryRef.current = { songId: song.id, attempts: 0 };
            }
            if (streamRecoveryRef.current.attempts >= 2) {
                recordPlaybackDiagnostic({ event: 'stream_recovery_exhausted', songId: song.id, code: mediaError?.code });
                dispatchPauseWithTrace('Player pauseMusic dispatch site');
                dispatch(showToast({ message: 'This stream is unavailable. Please try another track.', type: 'error' }));
                return;
            }

            if (streamRecoveryInFlightRef.current) return;
            streamRecoveryInFlightRef.current = true;
            streamRecoveryRef.current.attempts += 1;
            const failedUrl = audio.currentSrc || audio.src;
            const resumePosition = Number.isFinite(audio.currentTime) ? audio.currentTime : savedCurrentTime;
            recordPlaybackDiagnostic({ event: 'stream_recovery_started', songId: song.id, code: mediaError?.code });

            try {
                const result = await fetchSongDetailsWithRetry(song.id, 1);
                if (currentSongRef.current?.id !== song.id) return;

                const refreshedSong = result.song;
                const media = refreshedSong?.downloadUrl || refreshedSong?.music;
                const refreshedUrl = Array.isArray(media)
                    ? (media.find((item: any) => item.quality === preferredQuality)?.url || media[media.length - 1]?.url || '')
                    : (media || '');

                if (!refreshedSong || !refreshedUrl || refreshedUrl === failedUrl) {
                    recordPlaybackDiagnostic({ event: 'stream_recovery_failed', songId: song.id, code: mediaError?.code });
                    dispatchPauseWithTrace('Player pauseMusic dispatch site');
                    dispatch(showToast({ message: 'Unable to refresh this audio stream. Please try another track.', type: 'error' }));
                    return;
                }

                pendingStreamRecoveryRef.current = { songId: song.id, position: Math.max(0, resumePosition || 0) };
                dispatch(setCurrentTime(Math.max(0, resumePosition || 0)));
                recordPlaybackDiagnostic({ event: 'stream_recovery_succeeded', songId: song.id });
                dispatch(playMusic({ ...refreshedSong, forcePlay: true }));
            } catch (error) {
                console.warn('[Player] Stream recovery request failed:', error);
                recordPlaybackDiagnostic({ event: 'stream_recovery_failed', songId: song.id, code: mediaError?.code });
                dispatchPauseWithTrace('Player pauseMusic dispatch site');
                dispatch(showToast({ message: 'Unable to refresh this audio stream. Please try another track.', type: 'error' }));
            } finally {
                streamRecoveryInFlightRef.current = false;
            }
        };

        audio.addEventListener('error', handleMediaError);
        return () => audio.removeEventListener('error', handleMediaError);
    }, [activeBuffer, currentSong?.id, currentSong?.music, isPlaying, preferredQuality, savedCurrentTime, dispatch]);

    useEffect(() => {
        if (nativePlaybackService.isAvailable) {
            nativePlaybackService.syncPlaybackIntent(isPlaying)
                .catch((error) => console.warn('[Player] Media3 playback state update failed:', error));
            return;
        }
        const activeAudio = getActiveAudio();
        if (isPlaying) {
            if (!activeAudio.currentSrc && !activeAudio.src) {
                console.warn('[Player] Play requested before an audio source was assigned:', {
                    songId: currentSongRef.current?.id,
                    readyState: activeAudio.readyState,
                    networkState: activeAudio.networkState,
                });
                return;
            }
            activeAudio.play().catch(e => console.warn("Playback failed", e));
        } else {
            console.info('[PlaybackTrace] pause() invoked from isPlaying effect', { songId: currentSongRef.current?.id, buffer: activeBuffer, activePaused: activeAudio.paused, inactivePaused: getInactiveAudio().paused });
            activeAudio.pause();
            getInactiveAudio().pause();
        }
    }, [isPlaying]);

    // Media3 position is sampled from the native decoder, not from the WebView's audio tags.
    useEffect(() => {
        if (!nativePlaybackService.isAvailable || !currentSong) return;
        let disposed = false;
        let inFlight = false;
        const syncPosition = async () => {
            if (disposed || inFlight) return;
            inFlight = true;
            try {
                const state = await nativePlaybackService.getPlaybackState();
                if (!state || disposed || state.mediaId !== currentSongRef.current?.id) return;
                const duration = Math.max(0, state.durationMs / 1000);
                const position = Math.max(0, state.positionMs / 1000);
                nativeDurationRef.current = duration;
                nativePositionRef.current = position;
                publishPlaybackPosition({ songId: state.mediaId, position, duration, playbackRate: playbackSpeed }, false);
                recordListeningPosition(position, duration, playbackSpeed, 5);
            } catch (error) {
                console.warn('[Player] Could not read Media3 playback position:', error);
            } finally {
                inFlight = false;
            }
        };
        void syncPosition();
        const timer = window.setInterval(() => { void syncPosition(); }, 500);
        let endedHandle: { remove: () => Promise<void> } | null = null;
        nativePlaybackService.addEndedListener(({ mediaId }) => {
            // A delayed STATE_ENDED callback from the previous item must not
            // advance or pause the newly selected Redux track.
            if (!isCurrentNativeTrackEvent(mediaId, currentSongRef.current?.id)) return;
            endListeningSession('completed');
            if (sleepTimerMode === 'endOfTrack') {
                dispatchPauseWithTrace('Player pauseMusic dispatch site');
                dispatch(setSleepTimer(null));
            } else if (repeatMode === 'one') {
                void nativePlaybackService.seekTo(0).then(() => nativePlaybackService.play());
                if (currentSongRef.current) startListeningSession(currentSongRef.current, playbackSpeedRef.current);
            } else {
                const index = songs.findIndex((song) => song.id === currentSongRef.current?.id);
                const isLastSong = index === songs.length - 1;
                if (isLastSong && repeatMode === 'none') {
                    if (isSongRadioEnabled && recommendations.length > 0) {
                        const randomSong = recommendations[Math.floor(Math.random() * Math.min(5, recommendations.length))];
                        setNextListeningAttribution('radio', 'autoplay');
                        dispatch(playMusic(randomSong));
                    } else {
                        dispatchPauseWithTrace('Player pauseMusic dispatch site');
                    }
                } else {
                    // Do not use the Web Audio gapless guard on the Media3 backend.
                    const nextQueuedSong = songs[index + 1];
                    if (nextQueuedSong && radioQueuedSongIdsRef.current.delete(String(nextQueuedSong.id))) {
                        setNextListeningAttribution('radio', 'autoplay');
                    }
                    dispatch(nextSong({ isManual: false }));
                }
            }
        }).then((handle) => {
            if (!handle) return;
            if (disposed) void handle.remove();
            else endedHandle = handle;
        }).catch((error) => console.warn('[Player] Media3 end listener unavailable:', error));
        return () => {
            disposed = true;
            window.clearInterval(timer);
            if (endedHandle) void endedHandle.remove();
        };
    }, [currentSong?.id, dispatch, repeatMode, sleepTimerMode, songs, isSongRadioEnabled, recommendations, playbackSpeed]);

    // Throttle both persistence and Media Session bridge updates. Browsers only
    // need periodic position snapshots; sending one on every timeupdate is noisy.
    const lastPositionStateUpdateRef = useRef<number>(0);

    // Persist a compact checkpoint only at meaningful lifecycle boundaries.
    useEffect(() => {
        if (isPlaying) return;
        if (nativePlaybackService.isAvailable) {
            void nativePlaybackService.getPlaybackState().then((state) => {
                if (!state || state.mediaId !== currentSongRef.current?.id || state.positionMs <= 0) return;
                const position = state.positionMs / 1000;
                savePlaybackCheckpoint(state.mediaId, position);
                dispatch(setCurrentTime(position));
            }).catch(() => undefined);
            return;
        }
        const position = getPlaybackPositionSnapshot();
        if (currentSong?.id && position.songId === currentSong.id && position.position > 0) {
            savePlaybackCheckpoint(currentSong.id, position.position);
            dispatch(setCurrentTime(position.position));
        }
    }, [isPlaying, currentSong?.id, activeBuffer, dispatch]);

    // Save playback position on pause, unload, and backgrounding
    useEffect(() => {
        const savePosition = () => {
            if (nativePlaybackService.isAvailable) {
                void nativePlaybackService.getPlaybackState().then((state) => {
                    if (!state || state.mediaId !== currentSongRef.current?.id || state.positionMs <= 0) return;
                    const position = state.positionMs / 1000;
                    savePlaybackCheckpoint(state.mediaId, position);
                    dispatch(setCurrentTime(position));
                }).catch(() => undefined);
                return;
            }
            const songId = currentSongRef.current?.id;
            const position = getPlaybackPositionSnapshot();
            if (songId && position.songId === songId && position.position > 0) {
                savePlaybackCheckpoint(songId, position.position);
                dispatch(setCurrentTime(position.position));
            }
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                savePosition();
            }
        };

        const checkpointTimer = window.setInterval(() => {
            if (!isPlayingRef.current) return;
            if (nativePlaybackService.isAvailable) {
                void nativePlaybackService.getPlaybackState().then((state) => {
                    if (state && state.mediaId === currentSongRef.current?.id) {
                        const position = state.positionMs / 1000;
                        savePlaybackCheckpoint(state.mediaId, position);
                        recordListeningPosition(position, state.durationMs / 1000, playbackSpeedRef.current, 20);
                    }
                }).catch(() => undefined);
                return;
            }
            const songId = currentSongRef.current?.id;
            const position = getPlaybackPositionSnapshot();
            if (songId && position.songId === songId) {
                savePlaybackCheckpoint(songId, position.position);
            }
        }, 15000);

        window.addEventListener('beforeunload', savePosition);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            window.clearInterval(checkpointTimer);
            window.removeEventListener('beforeunload', savePosition);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [dispatch, activeBuffer]);

    // Preload next song (Media3 currently owns one active item).
    useEffect(() => {
        if (nativePlaybackService.isAvailable) return;
        if (isGaplessEnabled && currentSong && songs.length > 0) {
            const next = getNextSong(currentSong, songs, shuffle, repeatMode, false);

            if (next) {
                getSongUrl(next, true).then(nextUrl => {
                    const inactiveAudio = getInactiveAudio();
                    if (nextUrl && inactiveAudio.src !== nextUrl) {
                        inactiveAudio.src = nextUrl;
                        inactiveAudio.load();
                    }
                });
            }
        }
    }, [currentSong?.id, songs, isGaplessEnabled, activeBuffer, getSongUrl, shuffle, repeatMode]);

    // Crossfade remains on the Web Audio backend; Media3 is single-item in this migration.
    useEffect(() => {
        if (nativePlaybackService.isAvailable) return;
        const activeAudio = getActiveAudio();
        const handleTimeUpdate = () => {
            if (!currentSong) return;
            const duration = activeAudio.duration;
            const currentTime = activeAudio.currentTime;

            // Publish the live clock to lightweight subscribers without dispatching
            // Redux actions or serializing the persisted application state.
            publishPlaybackPosition({
                songId: currentSong.id,
                position: currentTime,
                duration,
                playbackRate: activeAudio.playbackRate || 1,
            });
            recordListeningPosition(currentTime, duration, activeAudio.playbackRate || 1);

            // Keep browser/OS seek controls current without flooding the
            // Capacitor bridge or Media Session API with every timeupdate event.
            const now = Date.now();
            if (now - lastPositionStateUpdateRef.current >= 1000) {
                nativeMediaSession.updatePositionState(
                    duration || 0,
                    currentTime || 0,
                    activeAudio.playbackRate || 1
                );
                lastPositionStateUpdateRef.current = now;
            }

            // Update Progress Bar
            // Crossfade Trigger
            if (isGaplessEnabled && !isCrossfading && duration > 0 && currentTime > (duration - crossfadeDuration)) {
                if (repeatMode === 'one') {
                    // Don't crossfade into the same song
                } else if (repeatMode === 'none' && !shuffle && songs.findIndex(s => s.id === currentSong?.id) === songs.length - 1) {
                    // Don't crossfade at the very end if repeat is none
                } else {
                    setIsCrossfading(true);
                    startCrossfade();
                }
            }
        };

        const startCrossfade = async () => {
            const next = getNextSong(currentSong, songs, shuffle, repeatMode, false);

            if (!next) {
                setIsCrossfading(false);
                return;
            }

            const currentCrossfadeId = ++crossfadeRequestIdRef.current;
            let resolvedInactive: HTMLAudioElement | null = null;

            try {
                const url = await getSongUrl(next, true);
                if (crossfadeRequestIdRef.current !== currentCrossfadeId) return;
                if (!url) throw new Error('Next track has no playable source.');

                const inactiveBuffer = activeBuffer === 'A' ? 'B' : 'A';
                resolvedInactive = prepareAudioForSource(inactiveBuffer, url);
                const incomingAudio = resolvedInactive;
                if (crossfadeRequestIdRef.current !== currentCrossfadeId) return;
                incomingAudio.src = url;
                incomingAudio.volume = 0;
                crossfadeIncomingAudioRef.current = incomingAudio;
                crossfadeOutgoingAudioRef.current = activeAudio;
                crossfadeBaseVolumeRef.current = Math.min(1.0, Math.max(0, effectiveVolume));
                await incomingAudio.play();
                if (crossfadeRequestIdRef.current !== currentCrossfadeId) {
                    incomingAudio.pause();
                    if (crossfadeIncomingAudioRef.current === incomingAudio) crossfadeIncomingAudioRef.current = null;
                    if (crossfadeOutgoingAudioRef.current === activeAudio) crossfadeOutgoingAudioRef.current = null;
                    return;
                }

                // Ramp volumes
                const steps = 20;
                const interval = (crossfadeDuration * 1000) / steps;
                let step = 0;

                if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
                fadeIntervalRef.current = setInterval(() => {
                    if (crossfadeRequestIdRef.current !== currentCrossfadeId) {
                        if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
                        fadeIntervalRef.current = null;
                        incomingAudio.pause();
                        if (crossfadeOutgoingAudioRef.current === activeAudio) activeAudio.volume = crossfadeBaseVolumeRef.current;
                        if (crossfadeIncomingAudioRef.current === resolvedInactive) crossfadeIncomingAudioRef.current = null;
                        if (crossfadeOutgoingAudioRef.current === activeAudio) crossfadeOutgoingAudioRef.current = null;
                        return;
                    }
                    step++;
                    const progress = step / steps;

                    // Hardware volume scaled linearly during crossfade (booster gain is handled by audioEngine)
                    const baseVol = crossfadeBaseVolumeRef.current;
                    activeAudio.volume = baseVol * (1 - progress);
                    incomingAudio.volume = baseVol * progress;

                    if (step >= steps) {
                        if (fadeIntervalRef.current) {
                            clearInterval(fadeIntervalRef.current);
                            fadeIntervalRef.current = null;
                        }
                        // Complete transition
                        activeAudio.pause();
                        activeAudio.currentTime = 0;
                        crossfadeIncomingAudioRef.current = null;
                        crossfadeOutgoingAudioRef.current = null;
                        setActiveBuffer(activeBuffer === 'A' ? 'B' : 'A');
                        setIsCrossfading(false);

                        // Update Redux state to the new song
                        dispatch(playMusic({
                            ...next,
                            albumId: next?.album && typeof next.album !== 'string' ? next.album.id : undefined,
                            forcePlay: true, // Ensure it plays and handles state update correctly
                        }));
                    }
                }, interval);
            } catch (err) {
                if (crossfadeRequestIdRef.current === currentCrossfadeId) {
                    resolvedInactive?.pause();
                    if (crossfadeOutgoingAudioRef.current === activeAudio) activeAudio.volume = crossfadeBaseVolumeRef.current;
                    crossfadeIncomingAudioRef.current = null;
                    crossfadeOutgoingAudioRef.current = null;
                    console.error("Crossfade play failed", err);
                    setIsCrossfading(false);
                }
            }
        };

        const handleSongEnd = () => {
            if (!isCrossfading) {
                endListeningSession('completed');
                if (sleepTimerMode === 'endOfTrack') {
                    dispatchPauseWithTrace('Player pauseMusic dispatch site');
                    dispatch(setSleepTimer(null));
                    return;
                }

                if (repeatMode === 'one') {
                    const activeAudio = getActiveAudio();
                    activeAudio.currentTime = 0;
                    activeAudio.play().catch(e => console.warn("Playback failed", e));
                    if (currentSong) startListeningSession(currentSong, playbackSpeedRef.current);
                } else {
                    const index = songs.findIndex((song) => song.id === currentSong?.id);
                    const isLastSong = index === songs.length - 1;

                    if (isLastSong && repeatMode === 'none') {
                        if (isSongRadioEnabled && recommendations.length > 0) {
                            const randomSong = recommendations[Math.floor(Math.random() * Math.min(5, recommendations.length))];
                            setNextListeningAttribution('radio', 'autoplay');
                        dispatch(playMusic(randomSong));
                        } else {
                            // End of queue: stop playback gracefully
                            dispatchPauseWithTrace('Player pauseMusic dispatch site');
                        }
                    } else {
                        playNextInQueue(false);
                    }
                }
            }
        };

        currentListenersRef.current = { timeupdate: handleTimeUpdate, ended: handleSongEnd };
        bindAudioListeners(activeAudio);

        return () => {
            unbindAudioListeners(activeAudio);
        };
    }, [activeBuffer, currentSong, isGaplessEnabled, isCrossfading, crossfadeDuration, songs, effectiveVolume, dispatch, playNextInQueue, repeatMode, shuffle, isSongRadioEnabled, recommendations, sleepTimerMode, bindAudioListeners, unbindAudioListeners]);

    // Keep all output paths behind one controller so slider previews and
    // committed Redux values use identical native, HTMLAudio, and Web Audio rules.
    const applyPlaybackVolume = useCallback((volume: number) => {
        const safeVolume = Math.min(2.0, Math.max(0, Number.isFinite(volume) ? volume : 0.7));
        if (nativePlaybackService.isAvailable) {
            void nativePlaybackService.setVolume(safeVolume).catch((error) => {
                console.warn('[Player] Native volume update failed:', error);
            });
            return;
        }

        const hardwareVolume = Math.min(1.0, safeVolume);
        const softwareGain = isSourceWebAudioEligible && safeVolume > 1.0 ? safeVolume : 1.0;

        if (isCrossfading) {
            // Preserve crossfade ownership while applying live volume previews.
            crossfadeBaseVolumeRef.current = hardwareVolume;
        } else {
            audioRefA.current.volume = hardwareVolume;
            audioRefB.current.volume = hardwareVolume;
        }
        audioEngine.setBoosterGain(softwareGain);
    }, [isCrossfading, isSourceWebAudioEligible]);

    const handleVolumePreview = useCallback((volume: number) => {
        // Changing the target while muted must not make audio audible.
        if (!isMuted) applyPlaybackVolume(volume);
    }, [applyPlaybackVolume, isMuted]);

    const handleVolumeCommit = useCallback((volume: number) => {
        dispatch(setVolume(volume));
    }, [dispatch]);

    useEffect(() => {
        applyPlaybackVolume(effectiveVolume);
    }, [effectiveVolume, applyPlaybackVolume]);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
                setIsMoreMenuOpen(false);
            }
        };

        if (isMoreMenuOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isMoreMenuOpen]);

    const handleSeek = (time: number) => {
        if (nativePlaybackService.isAvailable) {
            if (Number.isFinite(time) && time >= 0) {
                nativePositionRef.current = time;
                publishPlaybackPosition({ songId: currentSongRef.current?.id || null, position: time, duration: nativeDurationRef.current, playbackRate: playbackSpeed }, true);
                savePlaybackCheckpoint(currentSongRef.current?.id, time);
                dispatch(setCurrentTime(time));
                void nativePlaybackService.seekTo(time);
                if (isHost && isJoined && !isInternalAction.current) broadcast('seek', { time });
            }
            return;
        }
        const activeAudio = getActiveAudio();
        if (Number.isFinite(time) && time >= 0) {
            activeAudio.currentTime = time;
            publishPlaybackPosition({ songId: currentSongRef.current?.id || null, position: time, duration: activeAudio.duration, playbackRate: activeAudio.playbackRate || 1 }, true);
            savePlaybackCheckpoint(currentSongRef.current?.id, time);
            dispatch(setCurrentTime(time));
            if (Number.isFinite(activeAudio.duration) && activeAudio.duration > 0) {
                nativeMediaSession.updatePositionState(
                    activeAudio.duration,
                    Math.min(time, activeAudio.duration),
                    activeAudio.playbackRate || 1
                );
                lastPositionStateUpdateRef.current = Date.now();
            }
            if (isHost && isJoined && !isInternalAction.current) {
                broadcast('seek', { time });
            }
        }
    };

    const handleProgressChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const newPercentage = parseFloat(event.target.value);
        if (nativePlaybackService.isAvailable) {
            handleSeek((newPercentage / 100) * nativeDurationRef.current);
            return;
        }
        const activeAudio = getActiveAudio();
        const newTime = (newPercentage / 100) * (activeAudio.duration || 0);
        handleSeek(newTime);
    };

    const handlePlayPause = () => {
        nativeMediaSession.cancelTransientResume();
        wasPlayingBeforeAudioFocusLossRef.current = false;
        dispatch(playMusic(currentSong));
    };

    const handleToggleFavorite = () => {
        if (!currentSong) return;
        if (!isFavorite) recordFavoriteInteraction(currentSong);
        dispatch(toggleFavoriteCloud(currentSong) as any);
    };

    const handleDoubleTap = (side: 'left' | 'right') => {
        const activeAudio = getActiveAudio();
        const seekAmount = side === 'left' ? -10 : 10;
        if (nativePlaybackService.isAvailable) {
            handleSeek(Math.max(0, Math.min(nativeDurationRef.current, nativePositionRef.current + seekAmount)));
        } else {
            activeAudio.currentTime = Math.max(0, Math.min(activeAudio.duration, activeAudio.currentTime + seekAmount));
        }
        setSeekAnimation(side === 'left' ? 'backward' : 'forward');
        setTimeout(() => setSeekAnimation(null), 500);
    };

    const handleDownloadCurrentSong = async () => {
        if (!currentSong) return;

        if (downloadedIds.includes(currentSong.id)) {
            dispatch(showToast({ message: `"${currentSong.name}" is already downloaded` }));
            setIsMoreMenuOpen(false);
            return;
        }

        const existingJob = downloadManager.getJob(currentSong.id);
        if (existingJob && ['waiting', 'downloading', 'paused'].includes(existingJob.status)) {
            dispatch(showToast({ message: `"${currentSong.name}" is already in the download queue` }));
            setIsMoreMenuOpen(false);
            return;
        }

        setIsDownloading(true);
        try {
            const added = await downloadManager.enqueueSong(currentSong, preferredQuality);
            dispatch(showToast({ message: added ? `Added "${currentSong.name}" to offline downloads` : `"${currentSong.name}" is already downloaded or queued` }));
        } catch (error) {
            console.warn('Unable to queue current song for offline download', error);
            dispatch(showToast({ message: 'Could not add this song to offline downloads' }));
        } finally {
            setIsDownloading(false);
            setIsMoreMenuOpen(false);
        }
    };

    const handleShare = async () => {
        const songUrl = window.location.origin + `/albums/${currentSong?.albumId}`;
        if (navigator.share) {
            try {
                await navigator.share({
                    title: currentSong?.name,
                    text: `Check out ${currentSong?.name} by ${currentSong?.primaryArtists} on Vibe On!`,
                    url: songUrl,
                });
            } catch (error) { console.log('Error sharing', error); }
        } else {
            navigator.clipboard.writeText(songUrl);
            alert('Link copied to clipboard!');
        }
    };

    return (
        <>
        <AnimatePresence>
            {currentSong && (
                <motion.div
                    key="mini-player"
                    data-testid="mini-player"
                    initial={{ y: 100, opacity: 0 }}
                    animate={{
                        y: 0,
                        opacity: 1,
                        scale: isPlaying ? 1 : [0.98, 0.97, 0.98],
                    }}
                    transition={{
                        scale: isPlaying ? { duration: 0.3 } : { duration: 3, repeat: Infinity, ease: "easeInOut" },
                        y: { type: 'spring', damping: 20, stiffness: 100 }
                    }}
                    exit={{ y: 100, opacity: 0 }}
                    whileTap={{ scale: 0.96 }}
                    drag="y"
                    dragConstraints={{ top: 0, bottom: 0 }}
                    onDragEnd={(_, info) => {
                        if (info.offset.y < -50) {
                            dispatch(setPlayerExpanded(true));
                        }
                    }}
                    onClick={() => dispatch(setPlayerExpanded(true))}
                    className={`dark:text-white fixed bottom-[var(--player-pill-bottom)] left-3 right-3 md:bottom-0 md:left-0 md:right-0 bg-white/80 dark:bg-gray-900/80 backdrop-blur-3xl border border-white/30 dark:border-white/10 md:border-t flex flex-col z-[210] rounded-[28px] md:rounded-none shadow-[0_20px_50px_rgba(0,0,0,0.3)] md:shadow-none cursor-pointer transition-all duration-500 ease-out ${uiTheme?.isOled ? 'dark:!bg-black/80' : ''}`}
                >
                    {/* Inner Clipping Container for Backgrounds */}
                    <div className="absolute inset-0 z-0 rounded-[28px] md:rounded-none overflow-hidden pointer-events-none">
                        {/* Animated Lava Lamp Background (Mobile Only) */}
                        <div className="absolute inset-0 z-0 pointer-events-none md:hidden opacity-30">
                            <motion.div
                                animate={{
                                    scale: isPlaying ? [1, 1.5, 1] : 1,
                                x: isPlaying ? [0, 100, 0] : 0,
                                y: isPlaying ? [0, -50, 0] : 0,
                                opacity: isPlaying ? [0.3, 0.5, 0.3] : 0.2
                            }}
                            transition={{ duration: 15, repeat: Infinity, ease: "easeInOut" }}
                            className="absolute -top-32 -left-32 w-96 h-96 rounded-full blur-[80px]"
                            style={{ background: uiTheme?.accentColor || '#ef4444' }}
                        />
                        <motion.div
                            animate={{
                                scale: isPlaying ? [1.5, 1, 1.5] : 1,
                                x: isPlaying ? [0, -100, 0] : 0,
                                y: isPlaying ? [0, 50, 0] : 0,
                                opacity: isPlaying ? [0.2, 0.4, 0.2] : 0.1
                            }}
                            transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }}
                            className="absolute -bottom-32 -right-32 w-[30rem] h-[30rem] rounded-full blur-[100px]"
                            style={{ background: uiTheme?.accentColor || '#ef4444' }}
                        />
                    </div>

                        <div className="absolute inset-0 z-0 pointer-events-none opacity-20">
                            <Visualizer audioRefs={[audioRefA, audioRefB]} isPlaying={isPlaying} />
                        </div>
                    </div>
                    <div className="flex justify-between items-center py-2.5 px-4 md:py-3 md:px-4 lg:px-8 relative">
                        <div className="absolute top-0 left-6 right-6 md:left-0 md:right-0 hidden md:block">
                            <ProgressScrubber
                                onChange={handleProgressChange}
                                onClick={(event) => event.stopPropagation()}
                                trackColor={uiTheme?.darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}
                                accentColor={uiTheme?.accentColor || 'var(--accent-color, #ef4444)'}
                                isPlaying={isPlaying}
                                songId={currentSong?.id}
                            />
                        </div>
                        {/* 1st div - Song Info */}
                        <div
                            className="flex justify-start items-center gap-3 md:gap-4 flex-1 min-w-0 lg:w-[30vw]"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <motion.div
                                drag="x"
                                dragConstraints={{ left: 0, right: 0 }}
                                onDragEnd={(_, info) => {
                                    if (info.offset.x > 100) prevSong();
                                    else if (info.offset.x < -100) playNextInQueue(true);
                                }}
                                className="flex-1 min-w-0 flex items-center gap-3 md:gap-4"
                            >
                                <div className="relative group shrink-0">
                                    <motion.img
                                        layoutId="player-album-art"
                                        src={imageUrl}
                                        alt=""
                                        className="w-[48px] h-[48px] md:w-[55px] md:h-[55px] rounded-xl shadow-lg object-cover"
                                        onDoubleClick={(e) => {
                                            e.stopPropagation();
                                            const rect = e.currentTarget.getBoundingClientRect();
                                            const x = e.clientX - rect.left;
                                            handleDoubleTap(x < rect.width / 2 ? 'left' : 'right');
                                        }}
                                    />
                                    <AnimatePresence>
                                        {seekAnimation && (
                                            <motion.div
                                                initial={{ opacity: 0, scale: 0.5 }}
                                                animate={{ opacity: 1, scale: 1 }}
                                                exit={{ opacity: 0, scale: 0.5 }}
                                                className={`absolute inset-0 flex items-center justify-center pointer-events-none z-10 ${seekAnimation === 'backward' ? 'pr-8' : 'pl-8'}`}
                                            >
                                                <div className="bg-black/40 text-white px-2 py-1 rounded-full text-[10px] font-bold">
                                                    {seekAnimation === 'backward' ? '-10s' : '+10s'}
                                                </div>
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                </div>
                                <div
                                    className="overflow-hidden flex-1 min-w-0 max-w-[180px] xs:max-w-[240px] sm:max-w-[300px] flex flex-col justify-center"
                                >
                                    <motion.div layoutId="player-song-name">
                                        <Marquee
                                            text={decodeHtmlEntities(currentSong?.name)}
                                            className="font-bold text-[13px] md:text-base leading-tight"
                                        />
                                    </motion.div>
                                    <motion.div layoutId="player-song-artist">
                                        <Marquee
                                            text={decodeHtmlEntities(currentSong?.primaryArtists)}
                                            className="text-[10px] md:text-xs text-gray-500 dark:text-gray-400 font-medium opacity-80"
                                            speed={20}
                                        />
                                    </motion.div>
                                </div>
                            </motion.div>
                            <div className="hidden lg:flex gap-2 items-center ml-2">
                                <div className="flex gap-2">
                                    <motion.button
                                        whileTap={{ scale: 0.8 }}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            handleToggleFavorite();
                                        }}
                                    >
                                        {isFavorite ? (
                                            <IoHeart
                                                className="text-primary cursor-pointer text-xl"
                                            />
                                        ) : (
                                            <IoHeartOutline
                                                className="text-gray-500 hover:text-primary cursor-pointer text-xl"
                                            />
                                        )}
                                    </motion.button>
                                    <div className="relative">
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                dispatch(openPlaylistModal(currentSong!));
                                            }}
                                            className="flex items-center"
                                        >
                                            <IoAddCircleOutline
                                                className="text-gray-500 hover:text-primary cursor-pointer text-xl"
                                                title="Add to Playlist"
                                            />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* 2nd div - Main Controls (Desktop) */}
                        <div className="hidden md:flex text-2xl lg:text-3xl gap-6 lg:gap-8 lg:w-[40vw] justify-center items-center">
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    dispatch(toggleShuffle());
                                }}
                                className="hidden sm:block"
                            >
                                <PiShuffleBold
                                    style={shuffle ? { color: uiTheme?.accentColor } : {}}
                                    className={`${shuffle ? '' : 'text-gray-400'} cursor-pointer hover:text-primary transition-colors`}
                                />
                            </button>
                            <motion.button
                                aria-label="Group Session"
                                whileTap={{ scale: 0.9 }}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    dispatch(setSessionModalOpen(true));
                                }}
                            >
                                <IoPeopleOutline
                                    className={`text-2xl cursor-pointer hover:text-primary transition-colors ${isJoined ? 'text-primary' : 'text-gray-700 dark:text-gray-200'}`}
                                />
                            </motion.button>
                            <motion.button
                                aria-label="Previous"
                                whileTap={{ scale: 0.9 }}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    prevSong();
                                }}
                            >
                                <IoMdSkipBackward
                                    className="text-gray-700 dark:text-gray-200 hover:text-primary cursor-pointer transition-colors"
                                />
                            </motion.button>

                            <motion.button
                                aria-label={isPlaying ? "Pause" : "Play"}
                                whileHover={{ scale: 1.1 }}
                                whileTap={{ scale: 0.9 }}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handlePlayPause();
                                }}
                                className="w-12 h-12 flex items-center justify-center rounded-full bg-primary text-white shadow-lg hover:bg-red-600 transition-colors"
                            >
                                {isPlaying ? <FaPause size={20} /> : <FaPlay size={20} className="ml-1" />}
                            </motion.button>

                            <motion.button
                                aria-label="Next"
                                whileTap={{ scale: 0.9 }}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    playNextInQueue(true);
                                }}
                            >
                                <IoMdSkipForward
                                    className="text-gray-700 dark:text-gray-200 hover:text-primary cursor-pointer transition-colors"
                                />
                            </motion.button>
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    dispatch(toggleRepeatMode());
                                }}
                                className="hidden sm:block"
                            >
                                {repeatMode === 'one' ? (
                                    <PiRepeatOnceBold style={{ color: uiTheme?.accentColor }} className="cursor-pointer transition-colors" />
                                ) : (
                                    <BiRepeat
                                        style={repeatMode === 'all' ? { color: uiTheme?.accentColor } : {}}
                                        className={`${repeatMode === 'all' ? '' : 'text-gray-400'} cursor-pointer hover:text-primary transition-colors`}
                                    />
                                )}
                            </button>
                        </div>

                        {/* 3rd div - Right Side Controls */}
                        <div className="flex lg:w-[30vw] justify-end items-center gap-2 md:gap-5">
                            {/* Mobile Play/Pause and Next */}
                            <div className="flex md:hidden items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                                <motion.button
                                    whileHover={{ scale: 1.1 }}
                                    whileTap={{ scale: 0.85, y: 2 }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handlePlayPause();
                                    }}
                                className="relative w-10 h-10 flex items-center justify-center rounded-xl bg-primary/10 text-primary group overflow-hidden"
                                >
                                <motion.div
                                    animate={{ opacity: isPlaying ? [0.1, 0.2, 0.1] : 0 }}
                                    transition={{ duration: 2, repeat: Infinity }}
                                    className="absolute inset-0 bg-primary"
                                />
                                {isPlaying ? <FaPause size={18} className="relative z-10" /> : <FaPlay size={18} className="relative z-10 ml-1" />}
                                </motion.button>
                                <motion.button
                                    whileHover={{ scale: 1.1 }}
                                    whileTap={{ scale: 0.85, x: 4 }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        playNextInQueue(true);
                                    }}
                                    className="w-10 h-10 flex items-center justify-center rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-900 dark:text-white transition-all"
                                >
                                    <IoMdSkipForward size={22} />
                                </motion.button>
                            </div>

                            {/* Desktop Visualizer Selector */}
                            <div className="hidden xl:flex items-center bg-gray-100 dark:bg-gray-800 rounded-full p-1 gap-1">
                                <button onClick={(e) => { e.stopPropagation(); dispatch(setVisualizerStyle('none')); }} className={`p-1.5 rounded-full transition-all ${visualizerStyle === 'none' ? 'bg-primary text-white shadow-sm' : 'text-gray-500 hover:text-primary'}`} title="Visualizer Off">
                                    <MdOutlineCloseFullscreen size={18} />
                                </button>
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        dispatch(setVisualizerStyle('bars'));
                                    }}
                                    className={`p-1.5 rounded-full transition-all ${visualizerStyle === 'bars' ? 'bg-primary text-white shadow-sm' : 'text-gray-500 hover:text-primary'}`}
                                    title="Bars Visualizer"
                                >
                                    <MdBarChart size={18} />
                                </button>
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        dispatch(setVisualizerStyle('waveform'));
                                    }}
                                    className={`p-1.5 rounded-full transition-all ${visualizerStyle === 'waveform' ? 'bg-primary text-white shadow-sm' : 'text-gray-500 hover:text-primary'}`}
                                    title="Waveform Visualizer"
                                >
                                    <MdShowChart size={18} />
                                </button>
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        dispatch(setVisualizerStyle('particles'));
                                    }}
                                    className={`p-1.5 rounded-full transition-all ${visualizerStyle === 'particles' ? 'bg-primary text-white shadow-sm' : 'text-gray-500 hover:text-primary'}`}
                                    title="Particles Visualizer"
                                >
                                    <MdBubbleChart size={18} />
                                </button>
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        dispatch(setVisualizerStyle('circular'));
                                    }}
                                    className={`p-1.5 rounded-full transition-all ${visualizerStyle === 'circular' ? 'bg-primary text-white shadow-sm' : 'text-gray-500 hover:text-primary'}`}
                                    title="Circular Visualizer"
                                >
                                    <MdDonutLarge size={18} />
                                </button>
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        dispatch(setVisualizerStyle('pixel'));
                                    }}
                                    className={`p-1.5 rounded-full transition-all ${visualizerStyle === 'pixel' ? 'bg-primary text-white shadow-sm' : 'text-gray-500 hover:text-primary'}`}
                                    title="Pixel Visualizer"
                                >
                                    <MdApps size={18} />
                                </button>
                            </div>

                            <motion.button
                                whileTap={{ scale: 0.9 }}
                                className="hidden lg:block"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    dispatch(setLyricsOpen(!isLyricsOpen));
                                }}
                            >
                                <MdOutlineLyrics
                                    className={`text-2xl cursor-pointer hover:text-primary transition-colors ${isLyricsOpen ? 'text-primary' : 'text-gray-700 dark:text-gray-200'}`}
                                />
                            </motion.button>
                            <div className="hidden lg:block" onClick={(e) => e.stopPropagation()}>
                                <SleepTimer />
                            </div>

                            <div className="relative" ref={moreMenuRef} onClick={(e) => e.stopPropagation()}>
                                <motion.button
                                    whileTap={{ scale: 0.9 }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setIsMoreMenuOpen(!isMoreMenuOpen);
                                    }}
                                    className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full cursor-pointer transition-colors flex items-center justify-center"
                                >
                                    <IoEllipsisVertical className="text-xl text-gray-700 dark:text-gray-200" />
                                </motion.button>

                                <AnimatePresence>
                                    {isMoreMenuOpen && (
                                        <motion.div
                                            initial={{ opacity: 0, scale: 0.95, y: 10 }}
                                            animate={{ opacity: 1, scale: 1, y: 0 }}
                                            exit={{ opacity: 0, scale: 0.95, y: 10 }}
                                            onClick={(e) => e.stopPropagation()}
                                            className="absolute bottom-full right-0 mb-4 w-60 bg-white dark:bg-gray-800 shadow-2xl rounded-2xl border border-gray-100 dark:border-gray-700 overflow-y-auto max-h-[70vh] custom-scrollbar py-2 z-[60]"
                                        >
                                            <div className="lg:hidden px-2 pb-2 mb-2 border-b border-gray-100 dark:border-gray-700">
                                                <div className="flex items-center gap-3 p-2">
                                                    <img src={imageUrl} alt="" className="w-10 h-10 rounded-lg shadow-sm" />
                                                    <div className="overflow-hidden">
                                                        <p className="text-sm font-bold truncate">{decodeHtmlEntities(currentSong?.name)}</p>
                                                        <p className="text-[10px] text-gray-500 truncate">{decodeHtmlEntities(currentSong?.primaryArtists)}</p>
                                                    </div>
                                                </div>
                                            </div>


                                            <button
                                                onClick={() => {
                                                    dispatch(toggleFavoriteCloud(currentSong!) as any);
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                                            >
                                                {isFavorite ? <IoHeart className="text-primary" size={20} /> : <IoHeartOutline size={20} />}
                                                {isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                                            </button>

                                            <button
                                                onClick={() => {
                                                    onShowMiniPlayer?.();
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors hidden lg:flex"
                                            >
                                                <MdOutlineCloseFullscreen size={20} /> Mini Player
                                            </button>

                                            <button
                                                onClick={() => {
                                                    dispatch(setQueueOpen(!isQueueOpen));
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                                            >
                                                <HiQueueList className={isQueueOpen ? 'text-primary' : ''} size={20} />
                                                {isQueueOpen ? 'Close Queue' : 'Open Queue'}
                                            </button>

                                            <button
                                                onClick={() => {
                                                    dispatch(openPlaylistModal(currentSong!));
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                                                title="Add to Playlist"
                                            >
                                                <IoAddCircleOutline size={20} /> Add to Playlist
                                            </button>

                                            <button
                                                onClick={() => {
                                                    dispatch(setEqualizerOpen(true));
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                                            >
                                                <MdOutlineGraphicEq size={20} /> Equalizer
                                            </button>

                                            <div className="xl:hidden border-t border-gray-100 dark:border-gray-700 my-1 pt-1">
                                                <p className="px-4 py-1 text-[10px] font-bold text-gray-400 uppercase">Visualizer Mode</p>
                                                <div className="grid grid-cols-3 px-4 py-2 gap-2">
                                                    <button onClick={() => { dispatch(setVisualizerStyle('none')); setIsMoreMenuOpen(false); }} className={`flex flex-col items-center gap-1 p-2 rounded-xl transition-colors ${visualizerStyle === 'none' ? 'bg-primary/10 text-primary' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`}><MdOutlineCloseFullscreen size={20} /><span className="text-[10px] font-bold uppercase">None</span></button>
                                                    <button
                                                        onClick={() => {
                                                            dispatch(setVisualizerStyle('bars'));
                                                            setIsMoreMenuOpen(false);
                                                        }}
                                                        className={`flex-1 flex flex-col items-center gap-1 p-2 rounded-xl transition-colors ${visualizerStyle === 'bars' ? 'bg-primary/10 text-primary' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                                                    >
                                                        <MdBarChart size={20} />
                                                        <span className="text-[10px] font-bold uppercase">Bars</span>
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            dispatch(setVisualizerStyle('waveform'));
                                                            setIsMoreMenuOpen(false);
                                                        }}
                                                        className={`flex-1 flex flex-col items-center gap-1 p-2 rounded-xl transition-colors ${visualizerStyle === 'waveform' ? 'bg-primary/10 text-primary' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                                                    >
                                                        <MdShowChart size={20} />
                                                        <span className="text-[10px] font-bold uppercase">Wave</span>
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            dispatch(setVisualizerStyle('particles'));
                                                            setIsMoreMenuOpen(false);
                                                        }}
                                                        className={`flex-1 flex flex-col items-center gap-1 p-2 rounded-xl transition-colors ${visualizerStyle === 'particles' ? 'bg-primary/10 text-primary' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                                                    >
                                                        <MdBubbleChart size={20} />
                                                        <span className="text-[10px] font-bold uppercase">Particles</span>
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            dispatch(setVisualizerStyle('circular'));
                                                            setIsMoreMenuOpen(false);
                                                        }}
                                                        className={`flex-1 flex flex-col items-center gap-1 p-2 rounded-xl transition-colors ${visualizerStyle === 'circular' ? 'bg-primary/10 text-primary' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                                                    >
                                                        <MdDonutLarge size={20} />
                                                        <span className="text-[10px] font-bold uppercase">Ring</span>
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            dispatch(setVisualizerStyle('pixel'));
                                                            setIsMoreMenuOpen(false);
                                                        }}
                                                        className={`flex-1 flex flex-col items-center gap-1 p-2 rounded-xl transition-colors ${visualizerStyle === 'pixel' ? 'bg-primary/10 text-primary' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`}
                                                    >
                                                        <MdApps size={20} />
                                                        <span className="text-[10px] font-bold uppercase">Grid</span>
                                                    </button>
                                                </div>
                                            </div>

                                            <button
                                                onClick={() => {
                                                    dispatch(setLyricsOpen(true));
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors lg:hidden"
                                            >
                                                <MdOutlineLyrics size={20} /> Lyrics
                                            </button>

                                            <button
                                                onClick={() => {
                                                    handleShare();
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                                            >
                                                <RiShareForwardLine size={20} /> Share Song
                                            </button>

                                            <button
                                                onClick={() => {
                                                    dispatch(setSongRadioEnabled(!isSongRadioEnabled));
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                                            >
                                                <PiShuffleBold className={isSongRadioEnabled ? 'text-primary' : ''} size={20} />
                                                Song Radio: {isSongRadioEnabled ? 'ON' : 'OFF'}
                                            </button>

                                            <div className="lg:hidden border-t border-gray-100 dark:border-gray-700 mt-1">
                                                <SleepTimer showLabel />
                                            </div>

                                            {isDownloading ? (
                                                <div className="px-4 py-3 flex items-center gap-3 text-sm text-gray-400">
                                                    <AiOutlineLoading3Quarters className="animate-spin text-primary" />
                                                    Downloading...
                                                </div>
                                            ) : (
                                                <button
                                                    onClick={handleDownloadCurrentSong}
                                                    className="w-full flex items-center gap-3 px-4 py-3 text-sm hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                                                >
                                                    <LuHardDriveDownload size={20} /> Download Song
                                                </button>
                                            )}

                                            <div className="border-t border-gray-100 dark:border-gray-700 my-1 pt-1">
                                                <p className="px-4 py-1 text-[10px] font-bold text-gray-400 uppercase">Playback Speed</p>
                                                <div className="flex px-4 py-2 gap-1.5 justify-between">
                                                    {([0.75, 1.0, 1.25, 1.5, 2.0] as const).map((speed) => (
                                                        <button
                                                            key={speed}
                                                            onClick={() => dispatch(setPlaybackSpeed(speed))}
                                                            className={`px-2 py-1 rounded-lg text-xs font-bold transition-all ${
                                                                playbackSpeed === speed
                                                                    ? 'bg-primary text-white shadow-sm'
                                                                    : 'hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300'
                                                            }`}
                                                        >
                                                            {speed}x
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>

                            <div
                                className="relative"
                                onMouseEnter={() => setIsVolumeVisible(true)}
                                onMouseLeave={() => setIsVolumeVisible(false)}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <button
                                    type="button"
                                    onClick={() => dispatch(toggleVolumeMute())}
                                    title={isMuted ? "Unmute" : "Mute"}
                                    className="text-gray-700 dark:text-gray-200 hover:text-primary text-2xl lg:text-3xl cursor-pointer hidden lg:block transition-colors"
                                >
                                    {isMuted || effectiveVolume === 0 ? <HiSpeakerXMark className="text-red-500" /> : <HiSpeakerWave />}
                                </button>
                                <div
                                    className={`absolute bottom-full right-0 mb-4 p-3 bg-white/90 dark:bg-gray-800/90 backdrop-blur-md shadow-xl rounded-2xl border border-white/20 transition-all duration-300 ${
                                        isVolumeVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none'
                                    }`}
                                >
                                    <VolumeSlider
                                        value={effectiveVolume}
                                        isMuted={isMuted}
                                        boostAvailable={isSourceWebAudioEligible}
                                        orientation="vertical"
                                        onPreview={handleVolumePreview}
                                        onCommit={handleVolumeCommit}
                                        sliderClassName="w-24 h-2 rounded-lg cursor-pointer -rotate-90 origin-center"
                                    />
                                </div>
                            </div>
                        </div>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
        <MobileNowPlaying
            isOpen={isPlayerExpanded}
            onClose={() => dispatch(setPlayerExpanded(false))}
            handlePlayPause={handlePlayPause}
            handleProgressChange={handleProgressChange}
            handleSeek={handleSeek}
            imageUrl={imageUrl || ''}
            audioRefs={[audioRefA, audioRefB]}
            isBoosterAvailable={isSourceWebAudioEligible}
            onVolumePreview={handleVolumePreview}
            onVolumeCommit={handleVolumeCommit}
            onOpenSession={() => dispatch(setSessionModalOpen(true))}
            onDownloadCurrentSong={handleDownloadCurrentSong}
            isDownloading={isDownloading}
        />

        <SessionModal
            isOpen={isSessionModalOpen}
            onClose={() => dispatch(setSessionModalOpen(false))}
            onSendReaction={sendReaction}
            toggleCall={toggleCall}
            toggleMute={toggleMute}
            sendMessage={sendMessage}
        />

        {/* Reaction Overlay (Floating Bubbles) */}
        <div className="fixed bottom-32 right-8 w-32 h-64 pointer-events-none z-[250] overflow-hidden">
            <AnimatePresence>
                {reactions.map((r) => (
                    <FloatingEmoji key={r.id} reaction={r} />
                ))}
            </AnimatePresence>
        </div>

        <AnimatePresence>
            {isLyricsOpen && currentSong && !isPlayerExpanded && (
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 20 }}
                    className={`fixed inset-0 z-[150] bg-black/60 backdrop-blur-xl flex flex-col ${uiTheme?.isOled ? 'dark:bg-black/90' : 'dark:bg-gray-900/90'}`}
                >
                    <div className="flex justify-between items-center p-6 border-b border-white/10">
                        <div className="flex items-center gap-4">
                            <img src={imageUrl} alt="" className="w-12 h-12 rounded-lg shadow-lg" />
                            <div>
                                <h2 className="text-xl font-bold">{decodeHtmlEntities(currentSong.name)}</h2>
                                <p className="text-sm text-gray-400">{decodeHtmlEntities(currentSong.primaryArtists)}</p>
                            </div>
                        </div>
                        <button
                            onClick={() => dispatch(setLyricsOpen(false))}
                            className="p-2 hover:bg-white/10 rounded-full transition-colors text-white"
                        >
                            <IoClose size={32} />
                        </button>
                    </div>
                    <div className="flex-1 overflow-hidden relative">
                         <div className="absolute inset-0 opacity-20 pointer-events-none">
                             <Visualizer audioRefs={[audioRefA, audioRefB]} isPlaying={isPlaying} />
                         </div>
                         <Lyrics
                            isOpen={true}
                            onClose={() => dispatch(setLyricsOpen(false))}
                            songId={currentSong.id}
                            songName={currentSong.name}
                            artistName={currentSong.primaryArtists}
                            onSeek={handleSeek}
                        />
                    </div>
                    {/* Bottom bar space for player visibility */}
                    <div className="h-24 bg-gradient-to-t from-black/40 to-transparent pointer-events-none" />
                </motion.div>
            )}
        </AnimatePresence>
        </>
    );
};

const FloatingEmoji = React.memo(({ reaction }: { reaction: any }) => {
    const randomX = useRef(Math.random() * 60 - 30).current;
    const duration = useRef(3 + Math.random() * 2).current;
    const delay = useRef(Math.random() * 0.2).current;

    return (
        <motion.div
            initial={{ opacity: 0, y: 200, x: 50 + randomX, scale: 0.5 }}
            animate={{
                opacity: [0, 1, 1, 0],
                y: -100,
                x: [50 + randomX, 50 + randomX + 20, 50 + randomX - 20, 50 + randomX],
                scale: [0.5, 1.2, 1, 0.8]
            }}
            exit={{ opacity: 0 }}
            transition={{
                duration: duration,
                ease: "easeOut",
                delay: delay,
                x: {
                    duration: duration,
                    repeat: Infinity,
                    repeatType: "reverse",
                    ease: "easeInOut"
                }
            }}
            className="absolute bottom-0 text-4xl filter drop-shadow-xl"
        >
            <div className="relative group">
                <span className="block">{reaction.emoji}</span>
                <motion.span
                    initial={{ opacity: 0, scale: 0 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="absolute -top-8 left-1/2 -translate-x-1/2 text-[10px] font-bold bg-black/60 text-white px-2 py-0.5 rounded-full whitespace-nowrap"
                >
                    {reaction.userName}
                </motion.span>
            </div>
        </motion.div>
    );
});
FloatingEmoji.displayName = 'FloatingEmoji';

export default Player;

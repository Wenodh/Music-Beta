import { usePlaybackPosition } from '../hooks/usePlaybackPosition';
import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAppSelector, useAppDispatch } from '../hooks/redux';
import { IoChevronDown, IoEllipsisHorizontal, IoHeartOutline, IoHeart, IoAddCircleOutline, IoOptionsOutline, IoClose } from 'react-icons/io5';
import { FaPlay, FaPause } from 'react-icons/fa';
import { IoMdSkipBackward, IoMdSkipForward } from 'react-icons/io';
import { BiRepeat } from 'react-icons/bi';
import { PiShuffleBold, PiRepeatOnceBold } from 'react-icons/pi';
import { MdOutlineLyrics, MdOutlineGraphicEq, MdBarChart, MdShowChart, MdBubbleChart, MdDonutLarge, MdApps } from 'react-icons/md';
import { HiQueueList, HiSpeakerWave, HiSpeakerXMark } from 'react-icons/hi2';
import { IoPeopleOutline } from 'react-icons/io5';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { playMusic, setCurrentTime, setPlaybackSpeed, setVisualizerStyle, nextSong as nextSongAction, prevSong as prevSongAction, toggleRepeatMode, toggleShuffle, setVolume, toggleMute } from '../features/musicplayer/musicPlayerSlice';
import { toggleFavoriteCloud } from '../features/library/libraryActions';
import { openPlaylistModal, setEqualizerOpen } from '../features/ui/uiSlice';
import Visualizer from './Visualizer';
import Lyrics from './Lyrics';
import { QueueContent } from './QueueContent';
import { useBackHandler } from '../hooks/useBackHandler';
import { backNavigationService } from '../services/backNavigationService';

interface MobileNowPlayingProps {
    isOpen: boolean;
    onClose: () => void;
    handlePlayPause: () => void;
    handleProgressChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
    handleSeek?: (time: number) => void;
    imageUrl: string;
    audioRefs: React.RefObject<HTMLAudioElement>[];
    isBoosterAvailable?: boolean;
    onOpenSession?: () => void;
}

const MobileNowPlaying: React.FC<MobileNowPlayingProps> = ({
    isOpen,
    onClose,
    handlePlayPause,
    handleProgressChange,
    handleSeek,
    imageUrl,
    audioRefs,
    isBoosterAvailable = true,
    onOpenSession
}) => {
    const dispatch = useAppDispatch();
    const { currentSong, isPlaying, currentTime: persistedCurrentTime, recommendations, songs, visualizerStyle, repeatMode, shuffle, playbackSpeed } = useAppSelector(state => state.musicPlayer);
    const playbackPosition = usePlaybackPosition(isOpen);
    const currentTime = playbackPosition.songId === currentSong?.id ? playbackPosition.position : persistedCurrentTime;
    const { favorites } = useAppSelector(state => state.library);
    const { theme } = useAppSelector(state => state.ui);
    const { isJoined } = useAppSelector(state => state.session);

    // States for overlays
    const { volume: reduxVolume, isMuted } = useAppSelector(state => state.musicPlayer);
    const effectiveVolume = isMuted ? 0 : (typeof reduxVolume === 'number' && !isNaN(reduxVolume) ? reduxVolume : 0.7);

    // States for overlays
    const [isLyricsOverlayOpen, setIsLyricsOverlayOpen] = useState(false);
    const [isQueueOverlayOpen, setIsQueueOverlayOpen] = useState(false);
    const [isInfoOverlayOpen, setIsInfoOverlayOpen] = useState(false);
    const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
    const [isVolumeSheetOpen, setIsVolumeSheetOpen] = useState(false);

    // Register nested MobileNowPlaying overlays with BackNavigationManager (higher priority than parent player)
    useBackHandler(isOpen && isVolumeSheetOpen, {
        id: 'mobile-player-volume-sheet',
        priority: backNavigationService.PRIORITY.NESTED_SHEET_OR_MENU + 20,
        onBack: () => setIsVolumeSheetOpen(false),
    });

    useBackHandler(isOpen && isMoreMenuOpen, {
        id: 'mobile-player-more-menu',
        priority: backNavigationService.PRIORITY.NESTED_SHEET_OR_MENU + 10,
        onBack: () => setIsMoreMenuOpen(false),
    });

    useBackHandler(isOpen && isLyricsOverlayOpen, {
        id: 'mobile-player-lyrics',
        priority: backNavigationService.PRIORITY.NESTED_SUB_VIEW + 10,
        onBack: () => setIsLyricsOverlayOpen(false),
    });

    useBackHandler(isOpen && isQueueOverlayOpen, {
        id: 'mobile-player-queue',
        priority: backNavigationService.PRIORITY.NESTED_SUB_VIEW + 10,
        onBack: () => setIsQueueOverlayOpen(false),
    });

    useBackHandler(isOpen && isInfoOverlayOpen, {
        id: 'mobile-player-info',
        priority: backNavigationService.PRIORITY.NESTED_SUB_VIEW + 10,
        onBack: () => setIsInfoOverlayOpen(false),
    });

    const [exitDirection, setExitDirection] = useState<number>(0);
    const [moveDirection, setMoveDirection] = useState<'forward' | 'backward' | 'none'>('none');
    const [isFloatingMenuOpen, setIsFloatingMenuOpen] = useState(false);

    const handleNext = () => {
        setExitDirection(-1000);
        setMoveDirection('forward');
        dispatch(nextSongAction());
    };

    const handlePrev = () => {
        setExitDirection(1000);
        setMoveDirection('backward');
        dispatch(prevSongAction());
    };

    const currentIndex = songs.findIndex(s => s.id === currentSong?.id);
    const songStack = useMemo(() => {
        if (!currentSong || songs.length === 0) return [];
        const stack = [];
        const safeIndex = Math.max(0, currentIndex);
        for (let i = 0; i < Math.min(3, songs.length); i++) {
            const index = (safeIndex + i) % songs.length;
            const song = songs[index];
            if (song) stack.push(song);
        }
        return stack;
    }, [currentSong, songs, currentIndex]);

    const getSongImage = (song: any) => {
        if (!song) return '';
        return Array.isArray(song.image) ? song.image[song.image.length - 1]?.url : song.image;
    };

    const isFavorite = favorites.some(s => s.id === currentSong?.id);

    const { reactions } = useAppSelector(state => state.session);

    if (!currentSong) return null;

    const duration = parseFloat(currentSong.duration?.toString() || '0');
    const progress = (currentTime / (duration || 1)) * 100;

    const formatTime = (time: number) => {
        const mins = Math.floor(time / 60);
        const secs = Math.floor(time % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    return (
        <AnimatePresence>
            {isOpen && (
                <motion.div
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    drag="y"
                    dragConstraints={{ top: 0, bottom: 0 }}
                    dragElastic={0.1}
                    onDragEnd={(_, info) => {
                        if (info.offset.y > 100 || info.velocity.y > 500) {
                            onClose();
                        }
                    }}
                    transition={{ type: 'spring', damping: 25, stiffness: 200, mass: 0.8 }}
                    className="fixed inset-0 z-[220] bg-gray-950 flex flex-col text-white overflow-hidden"
                >
                    {/* Full Background Visualizer */}
                    <div className="absolute inset-0 z-0">
                        <motion.div
                            className="absolute inset-0 opacity-30 blur-[120px] saturate-[2]"
                            style={{ backgroundColor: theme.accentColor }}
                        />
                        <Visualizer audioRefs={audioRefs} isPlaying={isPlaying} />
                        <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-black/60" />
                    </div>

                    {/* Header */}
                    <div className="relative z-10 flex items-center justify-between p-2 sm:p-4">
                        <button onClick={onClose} className="p-2 hover:bg-white/10 rounded-full transition-colors">
                            <IoChevronDown className="w-6 h-6 sm:w-7 sm:h-7" />
                        </button>
                        <div className="text-center flex-1 px-2 sm:px-4">
                            <p className="hidden xs:block text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.3em] text-gray-400">Now Playing</p>
                            <p className="text-xs sm:text-sm font-bold truncate max-w-[220px] mx-auto">{decodeHtmlEntities(typeof currentSong.album === 'string' ? currentSong.album : currentSong.album?.name || '')}</p>
                        </div>
                        <button
                            onClick={() => dispatch(openPlaylistModal(currentSong!))}
                            className="p-2 hover:bg-white/10 rounded-full transition-colors"
                        >
                            <IoAddCircleOutline className="w-6 h-6 sm:w-7 sm:h-7" />
                        </button>
                    </div>

                    {/* Main Layout Container */}
                    <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-2 sm:px-6 pt-4 pb-8 sm:py-8 overflow-hidden gap-y-4 sm:gap-y-8">

                        {/* Artwork & Vertical Volume Booster Container (Available on both Mobile & Desktop right beside album) */}
                        <div className="relative w-full flex items-center justify-center gap-2 xs:gap-3 sm:gap-6 z-[20] px-1 sm:px-0">
                            {/* Card Stack & Floating Menu */}
                            <div
                                className="relative flex-1 max-h-[40vh] aspect-square max-w-[240px] xs:max-w-[280px] sm:max-w-[380px] flex items-center justify-center"
                                style={{ perspective: '1200px' }}
                            >
                                <AnimatePresence mode="popLayout">
                                    {songStack.slice().reverse().map((song, index) => {
                                        const stackIndex = songStack.length - 1 - index;
                                        const isTop = stackIndex === 0;

                                        return (
                                            <motion.div
                                                key={song.id}
                                                style={{ zIndex: 50 - stackIndex }}
                                                initial={moveDirection === 'backward' && isTop ? { x: -1000, rotate: -45, opacity: 0 } : { scale: 0.8, y: 20, opacity: 0 }}
                                                animate={{
                                                    scale: 1 - stackIndex * 0.08,
                                                    y: stackIndex * 15,
                                                    z: -stackIndex * 150,
                                                    opacity: 1 - stackIndex * 0.3,
                                                    x: 0, rotate: 0
                                                }}
                                                exit={{
                                                    x: isTop ? exitDirection : 0,
                                                    opacity: 0,
                                                    rotate: isTop ? (exitDirection > 0 ? 45 : -45) : 0,
                                                    transition: { duration: 0.4 }
                                                }}
                                                drag={isTop ? "x" : false}
                                                dragConstraints={{ left: 0, right: 0 }}
                                                onDragEnd={(_, info) => {
                                                    if (isTop) {
                                                        if (info.offset.x > 100) handlePrev();
                                                        else if (info.offset.x < -100) handleNext();
                                                    }
                                                }}
                                                className="absolute inset-0"
                                            >
                                                <div className="relative w-full h-full">
                                                    <img
                                                        src={getSongImage(song)}
                                                        alt=""
                                                        className="w-full h-full object-cover rounded-[1.75rem] sm:rounded-[2rem] shadow-2xl border border-white/10"
                                                    />
                                                    {isTop && (
                                                        <div className="absolute inset-0 rounded-[1.75rem] sm:rounded-[2rem] bg-gradient-to-tr from-primary/20 to-transparent pointer-events-none" />
                                                    )}
                                                </div>
                                            </motion.div>
                                        );
                                    })}
                                </AnimatePresence>
                            </div>

                            {/* Direct Vertical Volume Slider beside Album Art (Mobile & Desktop) */}
                            <div
                                data-testid="expanded-volume-control"
                                className="flex flex-col items-center justify-between h-[210px] xs:h-[230px] sm:h-[260px] w-11 xs:w-12 sm:w-14 py-3 px-1 rounded-2xl sm:rounded-3xl bg-black/40 backdrop-blur-xl border border-white/10 shadow-2xl select-none shrink-0"
                            >
                                <span className={`text-[10px] xs:text-[11px] font-black tracking-wider ${effectiveVolume > 1.0 ? 'text-amber-400' : 'text-gray-300'}`}>
                                    {Math.round(effectiveVolume * 100)}%
                                </span>
                                {effectiveVolume > 1.0 && (
                                    <span className={`text-[7.5px] xs:text-[8.5px] font-extrabold px-1 py-0.2 rounded-full border ${
                                        isBoosterAvailable
                                            ? 'bg-amber-500/20 text-amber-400 border-amber-500/30'
                                            : 'bg-red-500/20 text-red-400 border-red-500/30'
                                    }`}>
                                        {isBoosterAvailable ? 'BOOST' : '100%'}
                                    </span>
                                )}
                                <div className="relative flex-1 flex items-center justify-center py-2 w-full">
                                    {/* 100% normal indicator tick mark */}
                                    <div
                                        className="absolute right-1 w-2 h-[2px] bg-white/40 pointer-events-none rounded-full"
                                        style={{ bottom: '50%' }}
                                        title="100% (Normal Ceiling)"
                                    />
                                    <div className="h-32 xs:h-36 sm:h-40 w-8 flex items-center justify-center relative">
                                        <input
                                            type="range"
                                            min="0"
                                            max="2"
                                            step="0.01"
                                            value={effectiveVolume}
                                            onChange={(e) => dispatch(setVolume(parseFloat(e.target.value)))}
                                            aria-label="Volume with Booster"
                                            className={`w-28 xs:w-32 sm:w-36 h-2.5 -rotate-90 origin-center rounded-lg appearance-none cursor-pointer transition-colors ${
                                                effectiveVolume > 1.0 ? 'accent-amber-400 bg-white/15' : 'accent-primary bg-white/15'
                                            }`}
                                        />
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => dispatch(toggleMute())}
                                    title={isMuted ? "Unmute" : "Mute"}
                                    className="p-1 xs:p-1.5 rounded-full hover:bg-white/10 active:scale-90 transition-transform text-gray-300 hover:text-white"
                                >
                                    {isMuted || effectiveVolume === 0 ? <HiSpeakerXMark size={18} className="text-red-400 sm:w-5 sm:h-5" /> : <HiSpeakerWave size={18} className="sm:w-5 sm:h-5" />}
                                </button>
                            </div>
                        </div>

                        {/* Content Group (Info, Progress, Controls) */}
                        <div className="w-full max-w-[320px] sm:max-w-[380px] flex flex-col gap-y-4 sm:gap-y-6 relative z-10">
                            {/* Song Info */}
                            <div className="relative w-full flex items-center justify-center px-2">
                                <div className="flex-1 min-w-0 text-center">
                                    <h2 className="text-xl sm:text-2xl font-black truncate leading-tight mb-0.5">{decodeHtmlEntities(currentSong.name)}</h2>
                                    <p className="text-sm sm:text-lg text-primary font-bold opacity-90 truncate">{decodeHtmlEntities(currentSong.primaryArtists)}</p>
                                </div>
                                <div className="absolute right-0 top-1/2 -translate-y-1/2">
                                    <button
                                        onClick={() => dispatch(toggleFavoriteCloud(currentSong!) as any)}
                                        className="shrink-0 p-2 active:scale-90 transition-transform"
                                    >
                                        {isFavorite ? <IoHeart className="text-primary w-7 h-7 sm:w-8 sm:h-8 shadow-[0_0_15px_rgba(var(--accent-rgb),0.4)]" /> : <IoHeartOutline className="w-7 h-7 sm:w-8 sm:h-8" />}
                                    </button>
                                </div>
                            </div>

                            {/* Progress */}
                            <div className="w-full">
                                <input
                                    type="range"
                                    min={0} max={100} step="0.1"
                                    value={progress}
                                    onChange={handleProgressChange}
                                    className="w-full h-1.5 bg-white/10 rounded-full appearance-none cursor-pointer accent-primary mb-3"
                                    style={{ background: `linear-gradient(to right, ${theme.accentColor} 0%, ${theme.accentColor} ${progress}%, rgba(255,255,255,0.1) ${progress}%, rgba(255,255,255,0.1) 100%)` }}
                                />
                                <div className="flex justify-between text-[10px] sm:text-xs font-bold text-gray-400 px-1">
                                    <span>{formatTime(currentTime)}</span>
                                    <span>{formatTime(duration)}</span>
                                </div>
                            </div>

                            {/* Controls */}
                            <div className="w-full flex items-center justify-between">
                                <button
                                    data-testid="shuffle-button"
                                    onClick={() => dispatch(toggleShuffle())}
                                    className={`p-2 transition-all ${shuffle ? 'text-white' : 'text-gray-500'}`}
                                >
                                    <PiShuffleBold className="w-5 h-5 sm:w-6 sm:h-6" style={shuffle ? { color: theme.accentColor } : {}} />
                                </button>
                                <div className="flex items-center gap-4 sm:gap-6">
                                    <IoMdSkipBackward onClick={handlePrev} className="w-8 h-8 sm:w-9 sm:h-9 cursor-pointer" />
                                    <div onClick={handlePlayPause} className="w-14 h-14 sm:w-20 sm:h-20 flex items-center justify-center rounded-full bg-white text-black shadow-xl active:scale-90 transition-transform">
                                        {isPlaying ? <FaPause className="w-6 h-6 sm:w-7 sm:h-7" /> : <FaPlay className="w-6 h-6 sm:w-7 sm:h-7 ml-1" />}
                                    </div>
                                    <IoMdSkipForward onClick={handleNext} className="w-8 h-8 sm:w-9 sm:h-9 cursor-pointer" />
                                </div>
                                <button
                                    data-testid="repeat-button"
                                    onClick={() => dispatch(toggleRepeatMode())}
                                    className={`p-2 transition-all ${repeatMode !== 'none' ? 'text-white' : 'text-gray-500'}`}
                                >
                                    {repeatMode === 'one' ? (
                                        <PiRepeatOnceBold className="w-5 h-5 sm:w-6 sm:h-6" style={{ color: theme.accentColor }} />
                                    ) : (
                                        <BiRepeat className="w-5 h-5 sm:w-6 sm:h-6" style={repeatMode === 'all' ? { color: theme.accentColor } : {}} />
                                    )}
                                </button>
                            </div>

                            {/* Options Bar */}
                            <div className="w-full flex items-center justify-around bg-white/5 backdrop-blur-xl rounded-3xl p-1 border border-white/10">
                                <button
                                    onClick={() => setIsLyricsOverlayOpen(true)}
                                    className="p-2.5 xs:p-3 sm:p-4 flex flex-col items-center gap-1 active:scale-90 transition-all"
                                >
                                    <MdOutlineLyrics size={24} className="text-gray-300" />
                                    <span className="text-[10px] font-bold uppercase text-gray-500">Lyrics</span>
                                </button>
                                <button
                                    onClick={() => onOpenSession?.()}
                                    className="p-2.5 xs:p-3 sm:p-4 flex flex-col items-center gap-1 active:scale-90 transition-all"
                                >
                                    <IoPeopleOutline size={24} className={isJoined ? 'text-primary' : 'text-gray-300'} />
                                    <span className="text-[10px] font-bold uppercase text-gray-500">Session</span>
                                </button>
                                <button
                                    onClick={() => dispatch(openPlaylistModal(currentSong!))}
                                    className="p-2.5 xs:p-3 sm:p-4 flex flex-col items-center gap-1 active:scale-90 transition-all"
                                >
                                    <IoAddCircleOutline size={24} className="text-gray-300" />
                                    <span className="text-[10px] font-bold uppercase text-gray-500">Add</span>
                                </button>
                                <button
                                    onClick={() => setIsVolumeSheetOpen(true)}
                                    className="sm:hidden p-2.5 xs:p-3 sm:p-4 flex flex-col items-center gap-1 active:scale-90 transition-all"
                                >
                                    {isMuted || effectiveVolume === 0 ? (
                                        <HiSpeakerXMark size={24} className="text-red-400" />
                                    ) : (
                                        <HiSpeakerWave size={24} className={effectiveVolume > 1.0 ? 'text-amber-400' : 'text-gray-300'} />
                                    )}
                                    <span className={`text-[10px] font-bold uppercase ${effectiveVolume > 1.0 ? 'text-amber-400' : 'text-gray-500'}`}>
                                        {Math.round(effectiveVolume * 100)}%
                                    </span>
                                </button>
                                <button
                                    onClick={() => setIsMoreMenuOpen(true)}
                                    className="p-2.5 xs:p-3 sm:p-4 flex flex-col items-center gap-1 active:scale-90 transition-all"
                                >
                                    <IoEllipsisHorizontal size={24} className="text-gray-300" />
                                    <span className="text-[10px] font-bold uppercase text-gray-500">More</span>
                                </button>
                            </div>
                    </div>

                    {/* Reaction Overlay (Floating Bubbles) for Mobile Player */}
                    <div className="absolute inset-0 pointer-events-none z-[55] overflow-hidden">
                        <AnimatePresence>
                            {reactions.map((r) => (
                                <FloatingEmojiMobile key={r.id} reaction={r} />
                            ))}
                        </AnimatePresence>
                    </div>
                </div>

                {/* OVERLAYS */}

                    {/* More Menu Overlay (Action Sheet) */}
                    <AnimatePresence>
                        {isMoreMenuOpen && (
                            <>
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    onClick={() => setIsMoreMenuOpen(false)}
                                    className="fixed inset-0 z-[240] bg-black/60 backdrop-blur-sm"
                                />
                                <motion.div
                                    initial={{ y: '100%' }}
                                    animate={{ y: 0 }}
                                    exit={{ y: '100%' }}
                                    transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                                    className="fixed bottom-0 left-0 right-0 z-[250] bg-gray-900 rounded-t-[32px] p-6 pb-12 border-t border-white/10"
                                >
                                    <div className="w-12 h-1.5 bg-white/20 rounded-full mx-auto mb-8" />

                                    <div className="grid grid-cols-2 gap-4 mb-8">
                                        {[
                                            { id: 'bars', label: 'Bars', icon: <MdBarChart size={24} /> },
                                            { id: 'waveform', label: 'Wave', icon: <MdShowChart size={24} /> },
                                            { id: 'particles', label: 'Bubbles', icon: <MdBubbleChart size={24} /> },
                                            { id: 'circular', label: 'Ring', icon: <MdDonutLarge size={24} /> },
                                        ].map(style => (
                                            <button
                                                key={style.id}
                                                onClick={() => {
                                                    dispatch(setVisualizerStyle(style.id as any));
                                                    setIsMoreMenuOpen(false);
                                                }}
                                                className={`flex items-center gap-3 p-4 rounded-2xl transition-all ${visualizerStyle === style.id ? 'bg-primary text-white shadow-lg shadow-primary/20' : 'bg-white/5 text-gray-300'}`}
                                            >
                                                {style.icon}
                                                <span className="font-bold text-sm">{style.label}</span>
                                            </button>
                                        ))}
                                    </div>

                                    <div className="space-y-2">
                                        <div className="p-4 bg-white/5 rounded-2xl border border-white/5">
                                            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Playback Speed</p>
                                            <div className="flex gap-2 justify-between">
                                                {([0.75, 1.0, 1.25, 1.5, 2.0] as const).map(speed => (
                                                    <button
                                                        key={speed}
                                                        onClick={() => dispatch(setPlaybackSpeed(speed))}
                                                        className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all ${
                                                            playbackSpeed === speed ? 'bg-primary text-white shadow-lg' : 'bg-white/10 text-gray-300 hover:bg-white/20'
                                                        }`}
                                                    >
                                                        {speed}x
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <button
                                            onClick={() => {
                                                setIsVolumeSheetOpen(true);
                                                setIsMoreMenuOpen(false);
                                            }}
                                            className="w-full flex items-center justify-between p-4 bg-white/5 rounded-2xl text-gray-200 active:scale-[0.98] transition-all"
                                        >
                                            <div className="flex items-center gap-4">
                                                <HiSpeakerWave size={24} className={effectiveVolume > 1.0 ? 'text-amber-400' : 'text-gray-300'} />
                                                <span className="font-bold">Volume & Booster</span>
                                            </div>
                                            <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${effectiveVolume > 1.0 ? 'bg-amber-500/20 text-amber-400' : 'bg-white/10 text-gray-400'}`}>
                                                {Math.round(effectiveVolume * 100)}%
                                            </span>
                                        </button>

                                        <button
                                            onClick={() => {
                                                setIsQueueOverlayOpen(true);
                                                setIsMoreMenuOpen(false);
                                            }}
                                            className="w-full flex items-center gap-4 p-4 bg-white/5 rounded-2xl text-gray-200 active:scale-[0.98] transition-all"
                                        >
                                            <HiQueueList size={24} />
                                            <span className="font-bold">Playing Queue</span>
                                        </button>
                                        <button
                                            onClick={() => {
                                                setIsInfoOverlayOpen(true);
                                                setIsMoreMenuOpen(false);
                                            }}
                                            className="w-full flex items-center gap-4 p-4 bg-white/5 rounded-2xl text-gray-200 active:scale-[0.98] transition-all"
                                        >
                                            <MdApps size={24} />
                                            <span className="font-bold">Track Details</span>
                                        </button>
                                        <button
                                            onClick={() => {
                                                dispatch(setEqualizerOpen(true));
                                                setIsMoreMenuOpen(false);
                                            }}
                                            className="w-full flex items-center gap-4 p-4 bg-white/5 rounded-2xl text-gray-200 active:scale-[0.98] transition-all"
                                        >
                                            <MdOutlineGraphicEq size={24} />
                                            <span className="font-bold">Equalizer</span>
                                        </button>
                                        <button
                                            onClick={() => {
                                                dispatch(openPlaylistModal(currentSong!));
                                                setIsMoreMenuOpen(false);
                                            }}
                                            className="w-full flex items-center gap-4 p-4 bg-white/5 rounded-2xl text-gray-200 active:scale-[0.98] transition-all"
                                        >
                                            <IoAddCircleOutline size={24} />
                                            <span className="font-bold">Add to Playlist</span>
                                        </button>
                                    </div>

                                    <button
                                        onClick={() => setIsMoreMenuOpen(false)}
                                        className="w-full mt-6 py-4 rounded-2xl bg-white/10 font-bold text-gray-400"
                                    >
                                        Close
                                    </button>
                                </motion.div>
                            </>
                        )}
                    </AnimatePresence>

                    {/* Lyrics Overlay */}
                    <AnimatePresence>
                        {isLyricsOverlayOpen && (
                            <motion.div
                                initial={{ y: '100%' }}
                                animate={{ y: 0 }}
                                exit={{ y: '100%' }}
                                transition={{ type: 'spring', damping: 30, stiffness: 300 }}
                                className="fixed inset-0 z-[230] bg-black/90 backdrop-blur-2xl flex flex-col"
                            >
                                <div className="flex items-center justify-between p-6 border-b border-white/10">
                                    <h2 className="text-xl font-bold">Lyrics</h2>
                                    <button onClick={() => setIsLyricsOverlayOpen(false)} className="p-2 bg-white/10 rounded-full">
                                        <IoChevronDown size={24} />
                                    </button>
                                </div>
                                <div className="flex-1 overflow-hidden">
                                    <Lyrics
                                        isOpen={true}
                                        onClose={() => setIsLyricsOverlayOpen(false)}
                                        songId={currentSong.id}
                                        songName={currentSong.name}
                                        artistName={currentSong.primaryArtists}
                                        onSeek={handleSeek}
                                    />
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>

                    {/* Queue Overlay */}
                    <AnimatePresence>
                        {isQueueOverlayOpen && (
                            <motion.div
                                initial={{ y: '100%' }}
                                animate={{ y: 0 }}
                                exit={{ y: '100%' }}
                                transition={{ type: 'spring', damping: 30, stiffness: 300 }}
                                className="fixed inset-0 z-[230] bg-black/90 backdrop-blur-2xl flex flex-col"
                            >
                                <div className="flex items-center justify-between p-6 border-b border-white/10">
                                    <div className="flex items-center gap-2">
                                        <h2 className="text-xl font-bold">Queue</h2>
                                        <span className="text-xs text-gray-500 font-bold">{songs.length} Tracks</span>
                                    </div>
                                    <button onClick={() => setIsQueueOverlayOpen(false)} className="p-2 bg-white/10 rounded-full">
                                        <IoChevronDown size={24} />
                                    </button>
                                </div>
                                <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
                                    <QueueContent />
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>

                    {/* Mobile Volume Booster Bottom Sheet */}
                    <AnimatePresence>
                        {isVolumeSheetOpen && (
                            <>
                                <motion.div
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    onClick={() => setIsVolumeSheetOpen(false)}
                                    className="fixed inset-0 z-[400] bg-black/70 backdrop-blur-sm"
                                />
                                <motion.div
                                    initial={{ y: '100%' }}
                                    animate={{ y: 0 }}
                                    exit={{ y: '100%' }}
                                    transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                                    className="fixed bottom-0 left-0 right-0 z-[410] bg-gray-900 rounded-t-[32px] p-6 pb-12 pb-safe border-t border-white/10 select-none shadow-[0_-10px_40px_rgba(0,0,0,0.8)]"
                                >
                                    <div className="w-12 h-1.5 bg-white/20 rounded-full mx-auto mb-6" />

                                    <div className="flex items-center justify-between mb-6">
                                        <div className="flex items-center gap-3">
                                            <button
                                                type="button"
                                                onClick={() => dispatch(toggleMute())}
                                                className="p-2.5 rounded-full bg-white/10 active:scale-95 transition-transform"
                                            >
                                                {isMuted || effectiveVolume === 0 ? <HiSpeakerXMark size={24} className="text-red-400" /> : <HiSpeakerWave size={24} />}
                                            </button>
                                            <div>
                                                <h3 className="text-lg font-black flex items-center gap-2">
                                                    Volume Control
                                                    {effectiveVolume > 1.0 && (
                                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                                            isBoosterAvailable
                                                                ? 'bg-amber-500/20 text-amber-400 border-amber-500/30'
                                                                : 'bg-red-500/20 text-red-400 border-red-500/30'
                                                        }`}>
                                                            {isBoosterAvailable ? 'BOOST ACTIVE' : 'BOOST UNAVAILABLE (NATIVE)'}
                                                        </span>
                                                    )}
                                                </h3>
                                                <p className="text-xs text-gray-400">
                                                    {isBoosterAvailable
                                                        ? 'Amplification up to 200% with soft limiter'
                                                        : 'Source does not support CORS boost. Native playback capped at 100%'}
                                                </p>
                                            </div>
                                        </div>
                                        <span className={`text-xl font-black ${effectiveVolume > 1.0 ? 'text-amber-400' : 'text-primary'}`}>
                                            {Math.round(effectiveVolume * 100)}%
                                        </span>
                                    </div>

                                    {/* Continuous 0-200% Slider with 100% midpoint mark */}
                                    <div className="relative mb-6 px-1">
                                        <div
                                            className="absolute top-1/2 -translate-y-1/2 w-1.5 h-4 bg-white/30 rounded-full pointer-events-none"
                                            style={{ left: '50%' }}
                                            title="100% Standard Ceiling"
                                        />
                                        <input
                                            type="range"
                                            min="0"
                                            max="2"
                                            step="0.01"
                                            value={effectiveVolume}
                                            onChange={(e) => dispatch(setVolume(parseFloat(e.target.value)))}
                                            className={`w-full h-3 rounded-lg appearance-none cursor-pointer bg-white/10 ${
                                                effectiveVolume > 1.0 ? 'accent-amber-400' : 'accent-primary'
                                            }`}
                                        />
                                        <div className="flex justify-between text-[11px] font-bold text-gray-400 mt-2 px-1">
                                            <span>0%</span>
                                            <span className="text-gray-300">100% (Standard)</span>
                                            <span className="text-amber-400">200% (Boost)</span>
                                        </div>
                                    </div>

                                    {/* Quick Presets */}
                                    <div className="grid grid-cols-4 gap-2 mb-6">
                                        {[0.5, 1.0, 1.5, 2.0].map((preset) => (
                                            <button
                                                key={preset}
                                                type="button"
                                                onClick={() => dispatch(setVolume(preset))}
                                                className={`py-2.5 rounded-xl text-xs font-black transition-all ${
                                                    Math.abs(effectiveVolume - preset) < 0.03
                                                        ? (preset > 1.0 ? 'bg-amber-500 text-black shadow-lg shadow-amber-500/30' : 'bg-primary text-white shadow-lg')
                                                        : 'bg-white/5 text-gray-300 hover:bg-white/10 active:scale-95'
                                                }`}
                                            >
                                                {preset * 100}%
                                            </button>
                                        ))}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => setIsVolumeSheetOpen(false)}
                                        className="w-full py-3 bg-white/10 hover:bg-white/15 rounded-2xl font-bold text-sm transition-colors"
                                    >
                                        Done
                                    </button>
                                </motion.div>
                            </>
                        )}
                    </AnimatePresence>

                    {/* Info Overlay */}
                    <AnimatePresence>
                        {isInfoOverlayOpen && (
                            <motion.div
                                initial={{ y: '100%' }}
                                animate={{ y: 0 }}
                                exit={{ y: '100%' }}
                                transition={{ type: 'spring', damping: 30, stiffness: 300 }}
                                className="fixed inset-0 z-[230] bg-black/90 backdrop-blur-2xl flex flex-col"
                            >
                                <div className="flex items-center justify-between p-6 border-b border-white/10">
                                    <h2 className="text-xl font-bold">Track Info</h2>
                                    <button onClick={() => setIsInfoOverlayOpen(false)} className="p-2 bg-white/10 rounded-full">
                                        <IoChevronDown size={24} />
                                    </button>
                                </div>
                                <div className="flex-1 overflow-y-auto p-8 custom-scrollbar">
                                    <div className="space-y-8">
                                        <div className="flex gap-6 items-center">
                                            <img src={imageUrl} alt="" className="w-32 h-32 rounded-3xl shadow-2xl object-cover" />
                                            <div>
                                                <h3 className="text-2xl font-black">{decodeHtmlEntities(currentSong.name)}</h3>
                                                <p className="text-primary font-bold">{decodeHtmlEntities(currentSong.primaryArtists)}</p>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 gap-4">
                                            {[
                                                { label: 'Album', value: decodeHtmlEntities(typeof currentSong.album === 'string' ? currentSong.album : currentSong.album?.name || 'Single') },
                                                { label: 'Release Year', value: currentSong.year || 'N/A' },
                                                { label: 'Duration', value: formatTime(duration) },
                                                { label: 'Language', value: currentSong.language || 'N/A' }
                                            ].map(item => (
                                                <div key={item.label} className="bg-white/5 p-4 rounded-2xl border border-white/5">
                                                    <p className="text-xs text-gray-400 font-bold uppercase tracking-wider mb-1">{item.label}</p>
                                                    <p className="font-bold">{item.value}</p>
                                                </div>
                                            ))}
                                        </div>

                                        {recommendations.length > 0 && (
                                            <div>
                                                <h4 className="text-lg font-black mb-4">You might also like</h4>
                                                <div className="space-y-3">
                                                    {recommendations.slice(0, 5).map(song => (
                                                        <div
                                                            key={song.id}
                                                            onClick={() => { dispatch(playMusic(song)); setIsInfoOverlayOpen(false); }}
                                                            className="flex items-center gap-4 bg-white/5 p-3 rounded-2xl hover:bg-white/10 transition-colors cursor-pointer"
                                                        >
                                                            <img src={Array.isArray(song.image) ? song.image[song.image.length - 1]?.url : song.image} className="w-12 h-12 rounded-xl object-cover" />
                                                            <div className="flex-1 min-w-0">
                                                                <p className="font-bold truncate">{decodeHtmlEntities(song.name)}</p>
                                                                <p className="text-xs text-gray-400 truncate">{decodeHtmlEntities(song.primaryArtists)}</p>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>

                </motion.div>
            )}
        </AnimatePresence>
    );
};

const FloatingEmojiMobile = React.memo(({ reaction }: { reaction: any }) => {
    const randomX = React.useRef(Math.random() * 80 - 40).current;
    const duration = React.useRef(3 + Math.random() * 2).current;
    const delay = React.useRef(Math.random() * 0.2).current;

    return (
        <motion.div
            initial={{ opacity: 0, y: '110vh', x: `calc(50% + ${randomX}px)`, scale: 0.5 }}
            animate={{
                opacity: [0, 1, 1, 0],
                y: '-10vh',
                x: [`calc(50% + ${randomX}px)`, `calc(50% + ${randomX + 30}px)`, `calc(50% + ${randomX - 30}px)`, `calc(50% + ${randomX}px)`],
                scale: [0.5, 1.5, 1.2, 0.8]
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
            className="absolute bottom-0 text-5xl filter drop-shadow-2xl"
        >
            <div className="relative group">
                <span className="block">{reaction.emoji}</span>
                <motion.span
                    initial={{ opacity: 0, scale: 0 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="absolute -top-10 left-1/2 -translate-x-1/2 text-[12px] font-bold bg-black/60 text-white px-3 py-1 rounded-full whitespace-nowrap"
                >
                    {reaction.userName}
                </motion.span>
            </div>
        </motion.div>
    );
});
FloatingEmojiMobile.displayName = 'FloatingEmojiMobile';

export default MobileNowPlaying;

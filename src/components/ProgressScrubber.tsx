import React, { memo, useEffect, useRef } from 'react';
import {
    getPlaybackPositionSnapshot,
    subscribePlaybackPosition,
} from '../services/playbackPositionStore';
import {
    interpolatePlaybackPosition,
    isPlaybackSnapshotStalled,
    MAX_PROGRESS_EXTRAPOLATION_MS,
} from '../utils/playbackProgress';

interface ProgressScrubberProps {
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
    onClick?: (event: React.MouseEvent<HTMLInputElement>) => void;
    trackColor: string;
    accentColor?: string;
    className?: string;
    isPlaying: boolean;
    songId?: string | null;
}

const ProgressScrubber: React.FC<ProgressScrubberProps> = ({
    onChange,
    onClick,
    trackColor,
    accentColor = 'var(--accent-color, #ef4444)',
    className = 'w-full h-[2px] md:h-[3px] cursor-pointer appearance-none',
    isPlaying,
    songId,
}) => {
    const inputRef = useRef<HTMLInputElement>(null);
    const isScrubbingRef = useRef(false);
    const resumeAnimationRef = useRef<(() => void) | null>(null);
    const isBufferingRef = useRef(false);

    useEffect(() => {
        let animationFrame: number | null = null;
        let anchor = {
            songId: null as string | null,
            position: 0,
            duration: 0,
            playbackRate: 1,
            timestamp: performance.now(),
        };

        const writeProgress = (position: number, duration: number) => {
            const input = inputRef.current;
            if (!input || isScrubbingRef.current) return;

            const percentage = duration > 0
                ? Math.min(100, Math.max(0, (position / duration) * 100))
                : 0;
            input.value = String(percentage);
            input.style.setProperty('--progress', `${percentage}%`);
        };

        const stopAnimation = () => {
            if (animationFrame !== null) {
                window.cancelAnimationFrame(animationFrame);
                animationFrame = null;
            }
        };

        const animate = (now: number) => {
            animationFrame = null;
            if (!isPlaying || isBufferingRef.current || document.hidden || isScrubbingRef.current || !inputRef.current?.getClientRects().length) return;

            const elapsed = Math.max(0, now - anchor.timestamp);
            const position = interpolatePlaybackPosition(
                anchor.position,
                anchor.duration,
                anchor.playbackRate,
                elapsed,
            );
            writeProgress(position, anchor.duration);

            // Wait for the next authoritative snapshot after this short window.
            // This prevents a stalled stream from letting the visual clock drift.
            if (elapsed < MAX_PROGRESS_EXTRAPOLATION_MS) {
                animationFrame = window.requestAnimationFrame(animate);
            }
        };

        const startAnimation = () => {
            if (!isPlaying || isBufferingRef.current || document.hidden || isScrubbingRef.current || !inputRef.current?.getClientRects().length || animationFrame !== null) return;
            animationFrame = window.requestAnimationFrame(animate);
        };

        resumeAnimationRef.current = startAnimation;

        const syncFromSnapshot = () => {
            const snapshot = getPlaybackPositionSnapshot();
            const matchesCurrentTrack = !songId || snapshot.songId === songId;
            const now = performance.now();
            const sameTrack = matchesCurrentTrack && anchor.songId === snapshot.songId;
            isBufferingRef.current = isPlaying && sameTrack && isPlaybackSnapshotStalled(
                anchor.position,
                snapshot.position,
                now - anchor.timestamp,
                anchor.playbackRate,
            );
            anchor = {
                songId: matchesCurrentTrack ? snapshot.songId : null,
                position: matchesCurrentTrack ? snapshot.position : 0,
                duration: matchesCurrentTrack ? snapshot.duration : 0,
                playbackRate: matchesCurrentTrack ? snapshot.playbackRate : 1,
                timestamp: now,
            };
            writeProgress(anchor.position, anchor.duration);
            startAnimation();
        };

        const unsubscribe = subscribePlaybackPosition(() => {
            syncFromSnapshot();
        });

        const handleVisibilityChange = () => {
            if (document.hidden) {
                stopAnimation();
            } else {
                syncFromSnapshot();
            }
        };

        syncFromSnapshot();
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            unsubscribe();
            resumeAnimationRef.current = null;
            stopAnimation();
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [isPlaying, songId]);

    const finishScrubbing = () => {
        if (!isScrubbingRef.current) return;
        isScrubbingRef.current = false;

        // handleSeek publishes a forced snapshot, so this re-anchors to the
        // seek target rather than allowing a stale pre-drag frame to win.
        const snapshot = getPlaybackPositionSnapshot();
        const matchesCurrentTrack = !songId || snapshot.songId === songId;
        const position = matchesCurrentTrack ? snapshot.position : 0;
        const duration = matchesCurrentTrack ? snapshot.duration : 0;
        const percentage = duration > 0
            ? Math.min(100, Math.max(0, (position / duration) * 100))
            : 0;

        if (inputRef.current) {
            inputRef.current.value = String(percentage);
            inputRef.current.style.setProperty('--progress', `${percentage}%`);
        }
        resumeAnimationRef.current?.();
    };

    return (
        <input
            ref={inputRef}
            type="range"
            min={0}
            max={100}
            step="0.1"
            defaultValue={0}
            aria-label="Playback position"
            data-testid="playback-scrubber"
            onChange={(event) => {
                const percentage = Number.parseFloat(event.currentTarget.value);
                event.currentTarget.style.setProperty('--progress', `${percentage}%`);
                onChange(event);
            }}
            onClick={onClick}
            onPointerDown={() => { isScrubbingRef.current = true; }}
            onPointerUp={finishScrubbing}
            onPointerCancel={finishScrubbing}
            onKeyDown={() => { isScrubbingRef.current = true; }}
            onKeyUp={finishScrubbing}
            onBlur={finishScrubbing}
            onLostPointerCapture={finishScrubbing}
            className={className}
            style={{
                background: `linear-gradient(to right, ${accentColor} 0%, ${accentColor} var(--progress, 0%), ${trackColor} var(--progress, 0%), ${trackColor} 100%)`,
            }}
        />
    );
};

export default memo(ProgressScrubber);

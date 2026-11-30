import React, { memo, useEffect, useRef } from 'react';
import {
    getPlaybackPositionSnapshot,
    subscribePlaybackPosition,
} from '../services/playbackPositionStore';

interface ProgressScrubberProps {
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
    onClick?: (event: React.MouseEvent<HTMLInputElement>) => void;
    trackColor: string;
}

const ProgressScrubber: React.FC<ProgressScrubberProps> = ({ onChange, onClick, trackColor }) => {
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const syncProgress = () => {
            const input = inputRef.current;
            if (!input) return;
            const { position, duration } = getPlaybackPositionSnapshot();
            const percentage = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
            input.value = String(percentage);
            input.style.setProperty('--progress', `${percentage}%`);
        };

        syncProgress();
        return subscribePlaybackPosition(syncProgress);
    }, []);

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
            onChange={onChange}
            onClick={onClick}
            className="w-full h-[2px] md:h-[3px] cursor-pointer appearance-none"
            style={{
                background: `linear-gradient(to right, var(--accent-color, #ef4444) 0%, var(--accent-color, #ef4444) var(--progress, 0%), ${trackColor} var(--progress, 0%), ${trackColor} 100%)`,
            }}
        />
    );
};

export default memo(ProgressScrubber);

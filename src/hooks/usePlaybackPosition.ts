import { useCallback, useSyncExternalStore } from 'react';
import {
    getPlaybackPositionSnapshot,
    subscribePlaybackPosition,
} from '../services/playbackPositionStore';

export const usePlaybackPosition = (enabled = true) => {
    const subscribe = useCallback(
        (listener: () => void) => enabled ? subscribePlaybackPosition(listener) : () => undefined,
        [enabled],
    );

    return useSyncExternalStore(
        subscribe,
        getPlaybackPositionSnapshot,
        getPlaybackPositionSnapshot,
    );
};

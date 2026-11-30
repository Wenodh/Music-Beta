import { useSyncExternalStore } from 'react';
import {
    getPlaybackPositionSnapshot,
    subscribePlaybackPosition,
} from '../services/playbackPositionStore';

export const usePlaybackPosition = () => useSyncExternalStore(
    subscribePlaybackPosition,
    getPlaybackPositionSnapshot,
    getPlaybackPositionSnapshot,
);

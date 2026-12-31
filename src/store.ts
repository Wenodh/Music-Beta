import { configureStore } from '@reduxjs/toolkit';
import { FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER } from 'redux-persist';
import { persistStore, persistReducer, createTransform } from 'redux-persist';
import storage from 'redux-persist/lib/storage'; // Use local storage for persistence
import { combineReducers } from '@reduxjs/toolkit';
import musicPlayerReducer from './features/musicplayer/musicPlayerSlice';
import languageReducer from './features/language/languageSlice';
import libraryReducer from './features/library/librarySlice';
import uiReducer from './features/ui/uiSlice';
import communityReducer from './features/social/communitySlice';
import authReducer from './features/auth/authSlice';
import sessionReducer from './features/session/sessionSlice';
import friendsReducer from './features/friends/friendsSlice';
import socialReducer from './features/social/socialSlice';
import { createListenerMiddleware, isAnyOf } from '@reduxjs/toolkit';
import { uploadSettings } from './features/settings/settingsActions';
import { setLanguage } from './features/language/languageSlice';
import { setAccentColor, setDarkMode, setOledMode, setFontStyle, setMobileNavItems, resetMobileNavItems, setMobileNavPosition, updateSettingsTimestamp } from './features/ui/uiSlice';
import {
    setPreferredQuality,
    setEqualizerEnabled,
    setEqualizerBand,
    setEqualizerPreset,
    setGaplessEnabled,
    setCrossfadeDuration,
    setSongRadioEnabled,
    setWifiOnly,
    setMaxConcurrency,
    setVisualizerStyle,
    toggleRepeatMode,
    toggleShuffle,
    playMusic
} from './features/musicplayer/musicPlayerSlice';
import { uploadHistoryCloud } from './features/library/libraryActions';
import { readPlaybackCheckpoint } from './services/playbackCheckpoint';

// Create listener middleware for automatic settings sync
const settingsListener = createListenerMiddleware();

settingsListener.startListening({
    matcher: isAnyOf(
        setLanguage,
        setAccentColor,
        setDarkMode,
        setOledMode,
        setFontStyle,
        setMobileNavItems,
        resetMobileNavItems,
        setMobileNavPosition,
        setPreferredQuality,
        setEqualizerEnabled,
        setEqualizerBand,
        setEqualizerPreset,
        setGaplessEnabled,
        setCrossfadeDuration,
        setSongRadioEnabled,
        setWifiOnly,
        setMaxConcurrency,
        setVisualizerStyle,
        toggleRepeatMode,
        toggleShuffle
    ),
    effect: async (_action, listenerApi) => {
        // Cancel older pending uploads so rapid slider/toggle changes produce one
        // upload containing the latest Redux settings snapshot.
        listenerApi.cancelActiveListeners();
        listenerApi.dispatch(updateSettingsTimestamp());

        try {
            await listenerApi.delay(1000);
            if (listenerApi.signal.aborted) return;
        } catch {
            // A newer settings action superseded this debounce window.
            return;
        }

        const state = listenerApi.getState() as RootState;
        if (state.library.isSyncing) return;

        listenerApi.dispatch(uploadSettings() as any);
    },
});

// Create listener middleware for history/recently played sync
const historyListener = createListenerMiddleware();

historyListener.startListening({
    actionCreator: playMusic,
    effect: async (action, listenerApi) => {
        await listenerApi.delay(100);
        const state = listenerApi.getState() as RootState;
        if (state.auth.user && state.musicPlayer.currentSong) {
            listenerApi.dispatch(uploadHistoryCloud(state.musicPlayer.currentSong) as any);
        }
    }
});

// Combine reducers
// VIBE-BUG-009: Exclude transient isJoined from Redux Persist whitelist to prevent ghost reconnect loops
const sessionPersistConfig = {
    key: 'session',
    storage,
    whitelist: ['roomCode'],
};

const rootReducer = combineReducers({
    musicPlayer: musicPlayerReducer,
    language: languageReducer,
    library: libraryReducer,
    ui: uiReducer,
    auth: authReducer,
    friends: friendsReducer,
    social: socialReducer,
    community: communityReducer,
    session: persistReducer(sessionPersistConfig, sessionReducer),
});

// Ensure ephemeral drawer state (isSettingsOpen, isQueueOpen) is never persisted or restored open across restarts
const musicPlayerTransform = createTransform(
    (inboundState: Record<string, unknown>) => ({
        ...inboundState,
        // Keep the live playback clock out of the frequently-written root snapshot.
        currentTime: 0,
        isSettingsOpen: false,
        isQueueOpen: false,
    }),
    (outboundState: Record<string, any>) => {
        const checkpoint = readPlaybackCheckpoint();
        const currentSongId = outboundState.currentSong?.id;
        return {
            ...outboundState,
            currentTime: checkpoint && checkpoint.songId === currentSongId
                ? checkpoint.position
                : (Number.isFinite(outboundState.currentTime) ? outboundState.currentTime : 0),
            isSettingsOpen: false,
            isQueueOpen: false,
        };
    },
    { whitelist: ['musicPlayer'] }
);

const persistConfig = {
    key: 'root',
    storage,
    whitelist: ['musicPlayer', 'language', 'library', 'ui', 'auth'],
    transforms: [musicPlayerTransform],
};

const persistedReducer = persistReducer(persistConfig, rootReducer);

export const store = configureStore({
    reducer: persistedReducer,
    middleware: (getDefaultMiddleware) =>
        getDefaultMiddleware({
            serializableCheck: {
                // redux-persist dispatches lifecycle actions whose payloads are intentionally non-serializable.
                ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
            },
        }).prepend(settingsListener.middleware, historyListener.middleware),
});

if (import.meta.env.DEV && typeof window !== 'undefined') {
    (window as any).__REDUX_STORE__ = store;
}

export const persistor = persistStore(store);

// Infer the `RootState` and `AppDispatch` types from the store itself
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

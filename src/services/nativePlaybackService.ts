import { Capacitor, registerPlugin, PluginListenerHandle } from '@capacitor/core';

interface Media3Plugin {
    setMediaItem(options: { uri?: string; base64?: string; title: string; artist: string; mediaId: string; artworkUri?: string }): Promise<void>;
    setQueue(options: { items: Array<{ uri: string; mediaId: string; title: string; artist: string; artworkUri?: string }>; repeatMode: 'none' | 'all' | 'one'; shuffle: boolean }): Promise<void>;
    play(): Promise<void>;
    pause(): Promise<void>;
    seekTo(options: { positionMs: number }): Promise<void>;
    setVolume(options: { volume: number }): Promise<void>;
    setPlaybackSpeed(options: { speed: number }): Promise<void>;
    getPlaybackState(): Promise<{ isPlaying: boolean; positionMs: number; durationMs: number; playbackState: number; mediaId: string }>;
    addListener(event: 'playbackEnded', listener: (data: { mediaId: string }) => void): Promise<PluginListenerHandle>;
    addListener(event: 'mediaItemTransition', listener: (data: { mediaId: string; reason: number }) => void): Promise<PluginListenerHandle>;
    addListener(event: 'nextTrackRequested', listener: (data: { source: string }) => void): Promise<PluginListenerHandle>;
    addListener(event: 'playbackChanged', listener: (data: { mediaId: string; isPlaying: boolean }) => void): Promise<PluginListenerHandle>;
    addListener(event: 'playbackIntentChanged', listener: (data: { mediaId: string; playWhenReady: boolean; audioFocusLoss: boolean; changeReason: number; changeReasonName: string }) => void): Promise<PluginListenerHandle>;
}

const Media3 = registerPlugin<Media3Plugin>('VibeOnPlayback');

/** Reject native callbacks from a previous media item after a queue transition. */
export const isCurrentNativeTrackEvent = (
    eventMediaId: string | null | undefined,
    currentSongId: string | null | undefined,
): boolean => Boolean(eventMediaId && currentSongId && eventMediaId === currentSongId);

class NativePlaybackService {
    private desiredPlaybackIntent: boolean | null = null;
    private playbackIntentRevision = 0;
    private playbackIntentQueue: Promise<void> = Promise.resolve();

    /** Native Media3 is enabled only when the Android bridge is actually registered. */
    get isAvailable(): boolean {
        return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('VibeOnPlayback');
    }

    private async invoke<T>(operation: () => Promise<T>, attempts = 20): Promise<T> {
        let lastError: unknown;
        for (let attempt = 0; attempt < attempts; attempt += 1) {
            try { return await operation(); }
            catch (error) {
                lastError = error;
                if (!(error instanceof Error) || !error.message.includes('not connected yet')) throw error;
                await new Promise((resolve) => window.setTimeout(resolve, 150));
            }
        }
        throw lastError;
    }

    async setMediaItem(options: { uri: string; title: string; artist: string; mediaId: string; artworkUri?: string }) {
        if (!this.isAvailable) return;
        this.playbackIntentRevision += 1;
        if (options.uri.startsWith('blob:')) {
            const blob = await fetch(options.uri).then((response) => response.blob());
            const bytes = new Uint8Array(await blob.arrayBuffer());
            // Encode aligned chunks to avoid constructing a second full-size binary string.
            const chunkSize = 0x6000; // divisible by 3, so independently encoded chunks concatenate safely.
            const encodedChunks: string[] = [];
            for (let offset = 0; offset < bytes.length; offset += chunkSize) {
                encodedChunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))));
            }
            const base64 = encodedChunks.join('');
            await this.invoke(() => Media3.setMediaItem({ ...options, uri: undefined, base64 }));
            return;
        }
        await this.invoke(() => Media3.setMediaItem(options));
    }

    async syncPlaybackIntent(shouldPlay: boolean) {
        if (!this.isAvailable) return;
        this.desiredPlaybackIntent = shouldPlay;
        const revision = ++this.playbackIntentRevision;
        this.playbackIntentQueue = this.playbackIntentQueue.catch(() => undefined).then(async () => {
            if (revision !== this.playbackIntentRevision || this.desiredPlaybackIntent !== shouldPlay) return;
            await this.invoke(() => shouldPlay ? Media3.play() : Media3.pause());
        });
        return this.playbackIntentQueue;
    }

    isExpectedPlaybackIntent(playWhenReady: boolean) {
        return this.desiredPlaybackIntent === playWhenReady;
    }

    async setQueue(options: { items: Array<{ uri: string; mediaId: string; title: string; artist: string; artworkUri?: string }>; repeatMode: 'none' | 'all' | 'one'; shuffle: boolean }) {
        if (!this.isAvailable || options.items.length === 0) return;
        await this.invoke(() => Media3.setQueue(options));
    }
    async addMediaItemTransitionListener(listener: (data: { mediaId: string; reason: number }) => void): Promise<PluginListenerHandle | null> {
        if (!this.isAvailable) return null;
        return Media3.addListener('mediaItemTransition', listener);
    }
    async play() { await this.syncPlaybackIntent(true); }
    async pause() { await this.syncPlaybackIntent(false); }
    async seekTo(seconds: number) {
        if (this.isAvailable) await this.invoke(() => Media3.seekTo({ positionMs: Math.max(0, seconds) * 1000 }));
    }
    async setVolume(volume: number) {
        if (this.isAvailable) await this.invoke(() => Media3.setVolume({ volume: Math.max(0, Math.min(1, volume)) }));
    }
    async setPlaybackSpeed(speed: number) {
        if (this.isAvailable) await this.invoke(() => Media3.setPlaybackSpeed({ speed }));
    }
    async getPlaybackState() {
        if (!this.isAvailable) return null;
        return this.invoke(() => Media3.getPlaybackState());
    }
    async addNextTrackListener(listener: (data: { source: string }) => void): Promise<PluginListenerHandle | null> {
        if (!this.isAvailable) return null;
        return Media3.addListener('nextTrackRequested', listener);
    }
    async addEndedListener(listener: (data: { mediaId: string }) => void): Promise<PluginListenerHandle | null> {
        if (!this.isAvailable) return null;
        return Media3.addListener('playbackEnded', listener);
    }
    async addPlaybackChangedListener(listener: (data: { mediaId: string; isPlaying: boolean }) => void): Promise<PluginListenerHandle | null> {
        if (!this.isAvailable) return null;
        return Media3.addListener('playbackChanged', listener);
    }
    async addPlaybackIntentListener(listener: (data: { mediaId: string; playWhenReady: boolean; audioFocusLoss: boolean; changeReason: number; changeReasonName: string }) => void): Promise<PluginListenerHandle | null> {
        if (!this.isAvailable) return null;
        return Media3.addListener('playbackIntentChanged', listener);
    }
}

export const nativePlaybackService = new NativePlaybackService();

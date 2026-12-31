import { describe, expect, it } from 'vitest';
import { nextSong, playMusic, playFromContext, prevSong, setCurrentTime, setSongs, setVisualizerStyle } from './musicPlayerSlice';
import reducer from './musicPlayerSlice';
import { Song, MusicPlayerState } from '../../types/music';

const song = (id: string) => ({ id, name: id, type: 'song', music: `https://example.test/${id}.mp3` } as unknown as Song);

const withQueue = (currentId: string, position: number): MusicPlayerState => {
    let state = reducer(undefined, setSongs([song('one'), song('two'), song('three')]));
    state = reducer(state, playMusic({ ...song(currentId), forcePlay: true }));
    return reducer(state, setCurrentTime(position));
};

describe('musicPlayerSlice visualizer defaults', () => {
    it('defaults new player state to no visualizer', () => {
        expect(reducer(undefined, { type: 'test/init' }).visualizerStyle).toBe('none');
    });

    it('allows a user-selected visualizer mode', () => {
        const state = reducer(undefined, setVisualizerStyle('waveform'));
        expect(state.visualizerStyle).toBe('waveform');
    });
});

describe('musicPlayerSlice track position', () => {
    it('resets the old position when advancing to the next track', () => {
        const state = reducer(withQueue('one', 142.5), nextSong());
        expect(state.currentSong?.id).toBe('two');
        expect(state.currentTime).toBe(0);
    });

    it('resets the old position when moving to the previous track', () => {
        const state = reducer(withQueue('two', 142.5), prevSong());
        expect(state.currentSong?.id).toBe('one');
        expect(state.currentTime).toBe(0);
    });

    it('preserves the position when repeat-one selects the same track', () => {
        let state = withQueue('one', 42);
        state = { ...state, repeatMode: 'one' };
        const next = reducer(state, nextSong({ isManual: false }));
        expect(next.currentSong?.id).toBe('one');
        expect(next.currentTime).toBe(42);
    });
});

describe('musicPlayerSlice context queue', () => {
    it('starts the selected track followed by remaining tracks in source order', () => {
        const state = reducer(undefined, playFromContext({ tracks: [song('one'), song('two'), song('three')], selectedTrackId: 'two' }));
        expect(state.currentSong?.id).toBe('two');
        expect(state.songs.map(track => track.id)).toEqual(['two', 'three']);
        expect(state.isPlaying).toBe(true);
        expect(state.currentTime).toBe(0);
    });
    it('replaces an existing queue on a new collection selection', () => {
        let state = reducer(undefined, setSongs([song('old-one'), song('old-two')]));
        state = reducer(state, playMusic({ ...song('old-one'), forcePlay: true }));
        state = reducer(state, playFromContext({ tracks: [song('new-one'), song('new-two')], selectedTrackId: 'new-one' }));
        expect(state.songs.map(track => track.id)).toEqual(['new-one', 'new-two']);
    });
    it('deduplicates tracks and uses only the selected track if it is absent from context', () => {
        const state = reducer(undefined, playFromContext({ tracks: [song('one'), song('one'), song('two')], selectedTrackId: 'missing', selectedSong: song('selected') }));
        expect(state.songs.map(track => track.id)).toEqual(['selected']);
    });
});

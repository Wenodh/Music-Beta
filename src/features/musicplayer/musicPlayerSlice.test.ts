import { describe, expect, it } from 'vitest';
import { nextSong, playMusic, prevSong, setCurrentTime, setSongs } from './musicPlayerSlice';
import reducer from './musicPlayerSlice';
import { Song, MusicPlayerState } from '../../types/music';

const song = (id: string) => ({ id, name: id, type: 'song', music: `https://example.test/${id}.mp3` } as unknown as Song);

const withQueue = (currentId: string, position: number): MusicPlayerState => {
    let state = reducer(undefined, setSongs([song('one'), song('two'), song('three')]));
    state = reducer(state, playMusic({ ...song(currentId), forcePlay: true }));
    return reducer(state, setCurrentTime(position));
};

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

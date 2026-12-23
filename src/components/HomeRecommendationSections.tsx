import React from 'react';
import Slider from './Slider';

interface HomeRecommendationSectionsProps {
    latestSongs: any[];
    trendingSongs: any[];
    recentlyPlayed: any[];
    chillPlaylists: any[];
    meditationPlaylists: any[];
    workoutPlaylists: any[];
    fallbackPlaylists: any[];
}

const getArtistName = (song: any): string => {
    const artists = song?.primaryArtists || song?.artist || song?.subtitle || '';
    return String(artists).split(',')[0].trim();
};

const HomeRecommendationSections: React.FC<HomeRecommendationSectionsProps> = ({
    latestSongs,
    trendingSongs,
    recentlyPlayed,
    chillPlaylists,
    meditationPlaylists,
    workoutPlaylists,
    fallbackPlaylists,
}) => {
    const recentIds = new Set(recentlyPlayed.map(song => String(song?.id)));
    const freshCandidates = (latestSongs.length ? latestSongs : trendingSongs)
        .filter(song => song?.id && !recentIds.has(String(song.id)))
        .slice(0, 24);

    const favouriteArtists = [...new Set(
        recentlyPlayed.slice(0, 5).map(getArtistName).filter(Boolean)
    )];
    const artistNeedles = favouriteArtists.map(artist => artist.toLocaleLowerCase());
    const becauseYouLike = [...latestSongs, ...trendingSongs]
        .filter(song => {
            if (!song?.id || recentIds.has(String(song.id))) return false;
            const artist = getArtistName(song).toLocaleLowerCase();
            return artist && artistNeedles.some(needle => artist.includes(needle) || needle.includes(artist));
        })
        .filter((song, index, songs) => songs.findIndex(item => String(item.id) === String(song.id)) === index)
        .slice(0, 24);

    const moodPlaylists = [
        ...chillPlaylists.slice(0, 4),
        ...meditationPlaylists.slice(0, 4),
        ...workoutPlaylists.slice(0, 4),
    ];
    const vibePlaylists = (moodPlaylists.length ? moodPlaylists : fallbackPlaylists.slice(0, 8))
        .filter((item, index, items) =>
            item?.id && items.findIndex(candidate => String(candidate.id) === String(item.id)) === index
        );

    return (
        <section className="mb-8 sm:mb-12 space-y-2" aria-label="Personalised music discovery">
            {freshCandidates.length > 0 && (
                <div>
                    <p className="text-[10px] sm:text-xs font-bold uppercase tracking-[0.18em] text-primary mb-1">A fresh rotation</p>
                    <Slider data={freshCandidates} title="Discover Weekly" />
                </div>
            )}

            {becauseYouLike.length > 0 && favouriteArtists.length > 0 && (
                <div>
                    <p className="text-[10px] sm:text-xs font-bold uppercase tracking-[0.18em] text-primary mb-1">
                        Based on {favouriteArtists.slice(0, 2).join(' and ')}
                    </p>
                    <Slider data={becauseYouLike} title="Because You Like" />
                </div>
            )}

            {vibePlaylists.length > 0 && (
                <div>
                    <p className="text-[10px] sm:text-xs font-bold uppercase tracking-[0.18em] text-primary mb-1">Pick a mood</p>
                    <Slider data={vibePlaylists} title="Your Vibe Right Now" />
                </div>
            )}
        </section>
    );
};

export default HomeRecommendationSections;

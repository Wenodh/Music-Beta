# Song Globe 🌍

Song Globe is Vibe On's interactive music-discovery surface. It combines the Three.js globe with provider-backed song search and local listening history.

## Discovery controls

- **Trending / language** — starts from the selected app language or a supported language shortcut.
- **Region** — South Asia, East Asia, Southeast Asia, Africa, Europe, Latin America, Middle East and North America.
- **Country** — curated country search hints, including India, South Korea, Japan, Indonesia, Nigeria, South Africa, Brazil, Mexico, United Kingdom, United States, France and Egypt.
- **Genre** — Pop, Hip-hop, Rock, Electronic, Classical, Jazz, Afrobeats, K-pop, R&B and Folk.
- **Search** — free-text song, artist or mood search. Input is debounced before requests are sent.
- **Reset filters** — restores the current app-language trending discovery.

Country and region selections are search terms sent to the configured music provider. They are discovery hints, not verified song-origin metadata or a geographic catalog guarantee. Results depend on provider indexing and availability.

## Request and cache behavior

- A filter combination generates at most three focused search requests.
- Search results are deduplicated by song ID and streamed into the scene as each request completes.
- Requests are aborted when the filter combination changes or the screen unmounts.
- An in-memory ten-minute result cache avoids repeating recent Globe searches during the same app session.
- The shared music API service also applies its normal request deduplication and persistent cache policy.
- The scene caps marker count at 120 on narrow viewports and 220 on wider viewports.

## Rendering and accessibility

- Repeated marker and pulse geometries are shared rather than allocating one geometry per song.
- Texture anisotropy is capped to reduce GPU cost on mobile devices.
- Camera animation reuses vectors inside the render loop.
- Search, region, country, genre and language controls are native keyboard-accessible form controls.
- Song preview actions expose accessible labels and remain visible on touch devices.

## Operational notes

- Globe discovery uses the existing Vibe On music API configuration; it introduces no new provider, key, account or paid service.
- If provider search does not return results for a country/region/genre combination, try a broader region, remove a filter, or search by artist/song.
- Validate performance on a physical Android device, especially after changing several filters and opening multiple song previews.

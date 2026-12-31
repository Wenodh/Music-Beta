import { Song } from '../types/music';

/**
 * Database configuration for offline storage.
 */
const DB_NAME = 'vibeon_offline';
const DB_VERSION = 2;
const STORE_NAME = 'songs';
const LIBRARY_STORE_NAME = 'songLibrary';

/**
 * Interface representing a song stored in IndexedDB.
 */
export interface OfflineSong extends Song {
    audioBlob: Blob;
    imageBlob: Blob;
    downloadedAt: number;
    size: number;
    quality?: string;
}

/** Lightweight Library record; deliberately excludes the potentially large audio blob. */
export type OfflineSongMetadata = Omit<OfflineSong, 'audioBlob'>;

/**
 * Initializes the IndexedDB database.
 * @returns {Promise<IDBDatabase>} A promise that resolves to the database instance.
 */
export const initDB = (): Promise<IDBDatabase> => {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
            const openRequest = event.target as IDBOpenDBRequest;
            const db = openRequest.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }

            if (!db.objectStoreNames.contains(LIBRARY_STORE_NAME)) {
                const libraryStore = db.createObjectStore(LIBRARY_STORE_NAME, { keyPath: 'id' });
                // Backfill lightweight records for users upgrading from schema v1.
                if (openRequest.transaction && openRequest.transaction.objectStoreNames.contains(STORE_NAME)) {
                    const cursorRequest = openRequest.transaction.objectStore(STORE_NAME).openCursor();
                    cursorRequest.onsuccess = () => {
                        const cursor = cursorRequest.result;
                        if (!cursor) return;
                        const { audioBlob: _audioBlob, ...metadata } = cursor.value as OfflineSong;
                        libraryStore.put(metadata);
                        cursor.continue();
                    };
                }
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
};

/**
 * Saves a song and its media blobs to offline storage.
 * @param {Song} song - The song metadata.
 * @param {Blob} audioBlob - The audio file blob.
 * @param {Blob} imageBlob - The cover art image blob.
 * @returns {Promise<void>}
 */
export const saveSongOffline = async (
    song: Song,
    audioBlob: Blob,
    imageBlob: Blob,
    quality?: string
): Promise<void> => {
    const db = await initDB();
    const offlineSong: OfflineSong = {
        ...song,
        audioBlob,
        imageBlob,
        quality,
        downloadedAt: Date.now(),
        size: audioBlob.size + imageBlob.size,
    };

    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME, LIBRARY_STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        store.put(offlineSong);
        transaction.objectStore(LIBRARY_STORE_NAME).put((({ audioBlob: _audioBlob, ...metadata }) => metadata)(offlineSong));

        transaction.oncomplete = () => resolve();
        transaction.onerror = () => {
            // VIBE-BUG-010: Categorize QuotaExceededError distinctly to prevent futile retries
            if (transaction.error?.name === 'QuotaExceededError') {
                reject(new Error('Storage quota exceeded. Please free up disk space to download more songs.'));
            } else {
                reject(transaction.error);
            }
        };
        transaction.onabort = () => reject(transaction.error);
    });
};

/**
 * Retrieves all songs from offline storage.
 * @returns {Promise<OfflineSong[]>}
 */
export const getOfflineSongs = async (): Promise<OfflineSong[]> => {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.getAll();

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
};

/**
 * Retrieves lightweight Library records without reading audio blobs.
 */
export const getOfflineSongMetadata = async (): Promise<OfflineSongMetadata[]> => {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(LIBRARY_STORE_NAME, 'readonly');
        const request = transaction.objectStore(LIBRARY_STORE_NAME).getAll();
        request.onsuccess = () => resolve(request.result as OfflineSongMetadata[]);
        request.onerror = () => reject(request.error);
    });
};

/**
 * Retrieves a specific song from offline storage by ID.
 * @param {string} id - The unique identifier of the song.
 * @returns {Promise<OfflineSong | undefined>}
 */
export const getOfflineSong = async (id: string): Promise<OfflineSong | undefined> => {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.get(id);

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
};

/**
 * Deletes a song from offline storage.
 * @param {string} id - The ID of the song to delete.
 * @returns {Promise<void>}
 */
export const deleteOfflineSong = async (id: string): Promise<void> => {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME, LIBRARY_STORE_NAME], 'readwrite');
        transaction.objectStore(STORE_NAME).delete(id);
        transaction.objectStore(LIBRARY_STORE_NAME).delete(id);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
    });
};

/**
 * Clears all songs from offline storage.
 * @returns {Promise<void>}
 */
export const deleteAllDownloads = async (): Promise<void> => {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME, LIBRARY_STORE_NAME], 'readwrite');
        transaction.objectStore(STORE_NAME).clear();
        transaction.objectStore(LIBRARY_STORE_NAME).clear();
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
    });
};

/**
 * Retrieves all downloaded song IDs from offline storage.
 * @returns {Promise<string[]>}
 */
export const getDownloadedSongIds = async (): Promise<string[]> => {
    const db = await initDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.getAllKeys();

        request.onsuccess = () => resolve(request.result.map(k => String(k)));
        request.onerror = () => reject(request.error);
    });
};

/**
 * Calculates storage statistics for downloaded content.
 * @returns {Promise<{ count: number; totalSize: number }>}
 */
export const getDownloadStorageInfo = async (): Promise<{ count: number; totalSize: number; quota?: number; usage?: number }> => {
    const songs = await getOfflineSongs();
    const totalSize = songs.reduce((acc, song) => acc + (song.size || 0), 0);

    let quota: number | undefined;
    let usage: number | undefined;

    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
        try {
            const estimate = await navigator.storage.estimate();
            quota = estimate.quota;
            usage = estimate.usage;
        } catch (e) {
            console.warn('Storage estimate unavailable', e);
        }
    }

    return {
        count: songs.length,
        totalSize,
        quota,
        usage,
    };
};

/**
 * Validates offline songs and removes corrupted/empty entries.
 */
export const cleanCorruptedOfflineSongs = async (): Promise<number> => {
    const songs = await getOfflineSongs();
    let cleanedCount = 0;

    for (const song of songs) {
        if (!song.audioBlob || song.audioBlob.size === 0 || !song.id) {
            await deleteOfflineSong(song.id);
            cleanedCount++;
        }
    }

    return cleanedCount;
};

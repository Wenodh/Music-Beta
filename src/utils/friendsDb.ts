import { openDB, DBSchema, IDBPDatabase } from 'idb';

export interface Friend {
    id: string;
    name: string;
    avatar?: string;
    addedAt: number;
}

export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'seen';

export interface PendingMessageDelivery {
    messageId: string;
    friendId: string;
    senderId: string;
    createdAt: number;
    updatedAt: number;
    attempts: number;
    nextAttemptAt: number;
    lastError?: string;
    /** Permanently deferred until the contact explicitly verifies their identity. */
    blocked?: boolean;
}

export interface DirectMessage {
    id: string;
    friendId: string;
    senderId: string;
    senderName: string;
    text: string;
    timestamp: number;
    seq?: number;
    status?: MessageStatus;
}

interface MessageSequenceRecord {
    /** Composite conversation + sender key; each direction has an independent sequence. */
    friendId: string;
    senderId: string;
    maxSeq: number;
}

export type CallDirection = 'incoming' | 'outgoing';
export type CallOutcome = 'connected' | 'missed' | 'declined' | 'busy' | 'cancelled';

export interface CallLogEntry {
    id: string;
    callId: string;
    peerId: string;
    peerName: string;
    direction: CallDirection;
    outcome: CallOutcome;
    callType: 'audio' | 'video';
    startedAt: number;
    durationSeconds: number;
}

export interface StoredCryptoKey {
    id: string; // 'local_identity' or 'peer:<peerId>'
    keyType: 'identity_keypair' | 'peer_public_key';
    publicKeyJwk: JsonWebKey;
    fingerprint?: string; // SHA-256 hex fingerprint of canonical JWK
    verificationStatus?: 'unverified' | 'verified' | 'key_changed';
    previousFingerprints?: string[]; // Audit history of rotated keys
    /** Non-extractable Web Crypto private key, structured-cloned by IndexedDB. */
    privateKey?: CryptoKey;
    /** Legacy exportable private key; read only for one-time migration. */
    privateKeyJwk?: JsonWebKey;
    /** Candidate key is kept separate until the user verifies its fingerprint. */
    pendingPublicKeyJwk?: JsonWebKey;
    pendingFingerprint?: string;
    createdAt: number;
    updatedAt: number;
}

export interface BlockedUserRecord {
    userId: string;
    blockedAt: number;
    reason?: string;
}

interface FriendsDBSchema extends DBSchema {
    friends: {
        key: string;
        value: Friend;
    };
    direct_messages: {
        key: string;
        value: DirectMessage;
        indexes: { 'by-friend': string };
    };
    message_sequences: {
        key: string;
        value: MessageSequenceRecord;
    };
    call_history: {
        key: string;
        value: CallLogEntry;
        indexes: { 'by-peer': string; 'by-timestamp': number };
    };
    crypto_keys: {
        key: string;
        value: StoredCryptoKey;
    };
    blocked_users: {
        key: string;
        value: BlockedUserRecord;
    };
    outbox: {
        key: string;
        value: PendingMessageDelivery;
        indexes: { 'by-friend': string; 'by-sender': string; 'by-next-attempt': number };
    };
}

/** Return the high-water mark for one sender, never the whole conversation. */
export const getMaxSequenceForSender = (
    messages: Pick<DirectMessage, 'senderId' | 'seq'>[],
    senderId: string
): number => messages.reduce(
    (max, message) => message.senderId === senderId ? Math.max(max, message.seq || 0) : max,
    0
);

const DB_NAME = 'vibeon_friends';
const DB_VERSION = 6;

let dbPromise: Promise<IDBPDatabase<FriendsDBSchema>> | null = null;

const getDB = () => {
    if (!dbPromise) {
        dbPromise = openDB<FriendsDBSchema>(DB_NAME, DB_VERSION, {
            upgrade(db, _oldVersion, _newVersion, tx) {
                if (!db.objectStoreNames.contains('friends')) {
                    db.createObjectStore('friends', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('direct_messages')) {
                    const store = db.createObjectStore('direct_messages', { keyPath: 'id' });
                    store.createIndex('by-friend', 'friendId');
                }
                if (!db.objectStoreNames.contains('message_sequences')) {
                    db.createObjectStore('message_sequences', { keyPath: 'friendId' });
                }
                if (!db.objectStoreNames.contains('call_history')) {
                    const callStore = db.createObjectStore('call_history', { keyPath: 'id' });
                    callStore.createIndex('by-peer', 'peerId');
                    callStore.createIndex('by-timestamp', 'startedAt');
                }
                if (!db.objectStoreNames.contains('crypto_keys')) {
                    db.createObjectStore('crypto_keys', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('blocked_users')) {
                    db.createObjectStore('blocked_users', { keyPath: 'userId' });
                }
                if (!db.objectStoreNames.contains('outbox')) {
                    const outbox = db.createObjectStore('outbox', { keyPath: 'messageId' });
                    outbox.createIndex('by-friend', 'friendId');
                    outbox.createIndex('by-sender', 'senderId');
                    outbox.createIndex('by-next-attempt', 'nextAttemptAt');
                }
                // Also upgrade installations that already created the initial outbox
                // schema before sender-scoped recovery was introduced.
                const outboxStore = tx.objectStore('outbox');
                if (!outboxStore.indexNames.contains('by-sender')) {
                    outboxStore.createIndex('by-sender', 'senderId');
                }
            },
        });
    }
    return dbPromise;
};

export const saveFriendLocal = async (friend: Friend) => {
    const db = await getDB();
    await db.put('friends', friend);
};

export const getFriendsLocal = async (): Promise<Friend[]> => {
    const db = await getDB();
    return await db.getAll('friends');
};

export const removeFriendLocal = async (id: string) => {
    const db = await getDB();
    await db.delete('friends', id);
};

export const saveDirectMessageLocal = async (msg: DirectMessage, queueForDelivery = false) => {
    const db = await getDB();
    // Save the outgoing message and its durable delivery operation atomically.
    const tx = db.transaction(['direct_messages', 'message_sequences', 'outbox'], 'readwrite');
    await tx.objectStore('direct_messages').put(msg);
    if (queueForDelivery) {
        const now = Date.now();
        await tx.objectStore('outbox').put({
            messageId: msg.id,
            friendId: msg.friendId,
            senderId: msg.senderId,
            createdAt: now,
            updatedAt: now,
            attempts: 0,
            nextAttemptAt: now,
        });
    }

    if (typeof msg.seq === 'number' && msg.seq > 0) {
        const sequenceStore = tx.objectStore('message_sequences');
        const sequenceKey = `${msg.friendId}::${msg.senderId}`;
        const existing = await sequenceStore.get(sequenceKey);
        await sequenceStore.put({
            friendId: sequenceKey,
            senderId: msg.senderId,
            maxSeq: Math.max(existing?.maxSeq || 0, msg.seq),
        });
    }

    await tx.done;
};

export const getPendingMessageDeliveriesLocal = async (senderId: string): Promise<PendingMessageDelivery[]> => {
    const db = await getDB();
    // Never resume another locally cached account's pending messages after account switching.
    const records = await db.getAllFromIndex('outbox', 'by-sender', senderId);
    return records.sort((a, b) => a.nextAttemptAt - b.nextAttemptAt || a.createdAt - b.createdAt);
};

export const removePendingMessageDeliveryLocal = async (messageId: string): Promise<void> => {
    const db = await getDB();
    await db.delete('outbox', messageId);
};

export const blockPendingMessageDeliveryLocal = async (messageId: string, reason: string): Promise<void> => {
    const db = await getDB();
    const tx = db.transaction('outbox', 'readwrite');
    const record = await tx.store.get(messageId);
    if (record) {
        await tx.store.put({
            ...record,
            blocked: true,
            updatedAt: Date.now(),
            nextAttemptAt: Number.MAX_SAFE_INTEGER,
            lastError: reason.slice(0, 240),
        });
    }
    await tx.done;
};

export const unblockPendingMessageDeliveriesForFriendLocal = async (friendId: string): Promise<void> => {
    const db = await getDB();
    const tx = db.transaction('outbox', 'readwrite');
    const keys = await tx.store.index('by-friend').getAllKeys(friendId);
    const now = Date.now();
    for (const key of keys) {
        const record = await tx.store.get(key);
        if (record?.blocked) {
            await tx.store.put({ ...record, blocked: false, updatedAt: now, nextAttemptAt: now, lastError: undefined });
        }
    }
    await tx.done;
};

export const removePendingMessageDeliveriesForFriendLocal = async (friendId: string): Promise<void> => {
    const db = await getDB();
    const tx = db.transaction('outbox', 'readwrite');
    const keys = await tx.store.index('by-friend').getAllKeys(friendId);
    await Promise.all(keys.map((key) => tx.store.delete(key)));
    await tx.done;
};

export const getPendingMessageRetryDelayMs = (attempt: number): number => {
    const safeAttempt = Math.max(1, Math.floor(attempt));
    return Math.min(5 * 60_000, 2_000 * (2 ** Math.min(safeAttempt - 1, 8)));
};

export const recordPendingMessageAttemptLocal = async (messageId: string, error?: unknown): Promise<void> => {
    const db = await getDB();
    const tx = db.transaction('outbox', 'readwrite');
    const record = await tx.store.get(messageId);
    if (!record) {
        await tx.done;
        return;
    }
    const attempts = record.attempts + 1;
    const baseDelay = getPendingMessageRetryDelayMs(attempts);
    const jitter = Math.floor(Math.random() * Math.min(5_000, baseDelay * 0.2));
    const message = error instanceof Error ? error.message : (error ? String(error) : undefined);
    const now = Date.now();
    await tx.store.put({
        ...record,
        attempts,
        updatedAt: now,
        nextAttemptAt: now + baseDelay + jitter,
        lastError: message?.slice(0, 240),
    });
    await tx.done;
};

export const deleteDirectMessageLocal = async (messageId: string): Promise<void> => {
    const db = await getDB();
    const tx = db.transaction(['direct_messages', 'outbox'], 'readwrite');
    await Promise.all([
        tx.objectStore('direct_messages').delete(messageId),
        tx.objectStore('outbox').delete(messageId),
    ]);
    await tx.done;
};

export const clearDirectMessagesForFriendLocal = async (friendId: string): Promise<void> => {
    const db = await getDB();
    const tx = db.transaction(['direct_messages', 'outbox'], 'readwrite');
    const messageKeys = await tx.objectStore('direct_messages').index('by-friend').getAllKeys(friendId);
    const outboxKeys = await tx.objectStore('outbox').index('by-friend').getAllKeys(friendId);
    await Promise.all([
        ...messageKeys.map((key) => tx.objectStore('direct_messages').delete(key)),
        ...outboxKeys.map((key) => tx.objectStore('outbox').delete(key)),
    ]);
    await tx.done;
};

export const updateDirectMessageStatusLocal = async (msgId: string, status: MessageStatus) => {
    const db = await getDB();
    const msg = await db.get('direct_messages', msgId);
    if (msg) {
        msg.status = status;
        await db.put('direct_messages', msg);
    }
};

export const updateDirectMessagesStatusByFriendLocal = async (friendId: string, status: MessageStatus, forSenderId?: string) => {
    const db = await getDB();
    const messages = await db.getAllFromIndex('direct_messages', 'by-friend', friendId);
    const tx = db.transaction('direct_messages', 'readwrite');
    for (const msg of messages) {
        if (!forSenderId || msg.senderId === forSenderId) {
            if (msg.status !== 'seen') {
                msg.status = status;
                await tx.store.put(msg);
            }
        }
    }
    await tx.done;
};

export const getDirectMessagesLocal = async (friendId: string): Promise<DirectMessage[]> => {
    const db = await getDB();
    const messages = await db.getAllFromIndex('direct_messages', 'by-friend', friendId);
    return messages.sort((a, b) => a.timestamp - b.timestamp);
};

export const getMaxRecordedSequenceLocal = async (friendId: string, senderId: string): Promise<number> => {
    const db = await getDB();
    const sequenceKey = `${friendId}::${senderId}`;
    const savedSequence = await db.get('message_sequences', sequenceKey);
    if (savedSequence) return savedSequence.maxSeq;

    // Backfill only this sender's sequence. Outgoing and incoming messages must
    // never share a high-water mark or valid peer messages can be rejected.
    const messages = await db.getAllFromIndex('direct_messages', 'by-friend', friendId);
    const maxSeq = getMaxSequenceForSender(messages, senderId);
    if (maxSeq > 0) {
        await db.put('message_sequences', { friendId: sequenceKey, senderId, maxSeq });
    }
    return maxSeq;
};

export const getNextMessageSequenceLocal = async (friendId: string, senderId: string): Promise<number> => {
    const db = await getDB();
    const tx = db.transaction(['direct_messages', 'message_sequences'], 'readwrite');
    const sequenceStore = tx.objectStore('message_sequences');
    const sequenceKey = `${friendId}::${senderId}`;
    const savedSequence = await sequenceStore.get(sequenceKey);
    let maxSeq = savedSequence?.maxSeq || 0;

    if (!savedSequence) {
        const messages = await tx.objectStore('direct_messages').index('by-friend').getAll(friendId);
        maxSeq = getMaxSequenceForSender(messages, senderId);
    }

    const nextSequence = maxSeq + 1;
    await sequenceStore.put({ friendId: sequenceKey, senderId, maxSeq: nextSequence });
    await tx.done;
    return nextSequence;
};

export const isMessageReplayOrDuplicateLocal = async (
    friendId: string,
    messageId: string,
    seq: number | undefined,
    senderId: string
): Promise<{ isDuplicate: boolean; isReplay: boolean; maxSeq: number }> => {
    const db = await getDB();
    const existingById = await db.get('direct_messages', messageId);
    if (existingById) {
        return { isDuplicate: true, isReplay: false, maxSeq: 0 };
    }

    if (typeof seq === 'number' && seq > 0) {
        const maxSeq = await getMaxRecordedSequenceLocal(friendId, senderId);
        if (maxSeq > 0 && seq <= maxSeq) {
            return { isDuplicate: false, isReplay: true, maxSeq };
        }
        return { isDuplicate: false, isReplay: false, maxSeq };
    }

    return { isDuplicate: false, isReplay: false, maxSeq: 0 };
};

export const getUnreadDirectMessageCountsLocal = async (currentUserId: string): Promise<Record<string, number>> => {
    const db = await getDB();
    const messages = await db.getAll('direct_messages');
    const counts: Record<string, number> = {};
    for (const msg of messages) {
        if (msg.senderId !== currentUserId && msg.status !== 'seen') {
            counts[msg.friendId] = (counts[msg.friendId] || 0) + 1;
        }
    }
    return counts;
};

export const saveCallLogLocal = async (log: CallLogEntry): Promise<void> => {
    const db = await getDB();
    await db.put('call_history', log);
};

export const getCallHistoryLocal = async (): Promise<CallLogEntry[]> => {
    const db = await getDB();
    const logs = await db.getAll('call_history');
    return logs.sort((a, b) => b.startedAt - a.startedAt);
};

export const deleteCallLogLocal = async (id: string): Promise<void> => {
    const db = await getDB();
    await db.delete('call_history', id);
};

export const clearCallHistoryLocal = async (): Promise<void> => {
    const db = await getDB();
    await db.clear('call_history');
};

// Crypto key storage
export const saveCryptoKeyLocal = async (keyRecord: StoredCryptoKey): Promise<void> => {
    const db = await getDB();
    await db.put('crypto_keys', keyRecord);
};

export const getCryptoKeyLocal = async (id: string): Promise<StoredCryptoKey | undefined> => {
    const db = await getDB();
    return await db.get('crypto_keys', id);
};

// Blocked users storage
export const blockUserLocal = async (userId: string, reason?: string): Promise<void> => {
    const db = await getDB();
    await db.put('blocked_users', {
        userId,
        blockedAt: Date.now(),
        reason,
    });
};

export const unblockUserLocal = async (userId: string): Promise<void> => {
    const db = await getDB();
    await db.delete('blocked_users', userId);
};

export const isUserBlockedLocal = async (userId: string): Promise<boolean> => {
    const db = await getDB();
    const rec = await db.get('blocked_users', userId);
    return Boolean(rec);
};

export const getBlockedUsersLocal = async (): Promise<BlockedUserRecord[]> => {
    const db = await getDB();
    return await db.getAll('blocked_users');
};

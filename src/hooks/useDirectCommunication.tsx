import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useAppDispatch, useAppSelector } from './redux';
import { supabase } from '../lib/supabase';
import { RealtimeChannel } from '@supabase/supabase-js';
import {
    setFriendsList,
    addDirectMessage,
    updateMessageStatus,
    markFriendMessagesSeen,
    setIncomingCall,
    setWaitingCall,
    promoteWaitingCall,
    setCallQuality,
    startDirectCall,
    updateCallStatus,
    setCallMuted,
    setCallVideoEnabled,
    setRemoteVideoEnabled,
    setCallFacingMode,
    setCallSpeakerOn,
    setCallType,
    endDirectCall,
} from '../features/friends/friendsSlice';
import { CallType } from '../types/call';
import { classifyCallQuality, getIceRestartDelay, getMediaAccessErrorMessage, MAX_ICE_RESTART_ATTEMPTS } from '../services/webrtc/callReliability';
import { persistentAudioManager } from '../services/webrtc/persistentAudioManager';
import { iceServerService } from '../services/webrtc/iceServerService';
import { showToast } from '../features/ui/uiSlice';
import {
    getFriendsLocal,
    saveFriendLocal,
    getDirectMessagesLocal,
    saveDirectMessageLocal,
    updateDirectMessageStatusLocal,
    updateDirectMessagesStatusByFriendLocal,
    getNextMessageSequenceLocal,
    saveCallLogLocal,
    getPendingMessageDeliveriesLocal,
    removePendingMessageDeliveryLocal,
    removePendingMessageDeliveriesForFriendLocal,
    recordPendingMessageAttemptLocal,
    blockPendingMessageDeliveryLocal,
    isUserBlockedLocal,
    isMessageReplayOrDuplicateLocal,
    Friend,
    DirectMessage,
    CallLogEntry,
    CallOutcome,
} from '../utils/friendsDb';
import { e2eeService, EncryptedPayload } from '../services/e2eeService';
import { aggregateUserPresenceSessions } from '../utils/presenceUtils';
import { soundService } from '../services/soundService';
import { nativeCallNotificationService } from '../services/nativeCallNotificationService';
import { guestSessionService } from '../services/guestSessionService';

const isPeerConnectionClosed = (connection: RTCPeerConnection): boolean => connection.connectionState === 'closed';

export interface DirectCommunicationContextValue {
    sendDirectMessage: (friendId: string, text: string) => Promise<void>;
    callFriend: (friend: Friend, requestedCallType?: CallType) => Promise<void>;
    acceptIncomingCall: (callerId: string, callerName: string) => Promise<void>;
    declineIncomingCall: (callerId: string) => void;
    declineWaitingCall: () => void;
    endCall: () => void;
    toggleMute: () => void;
    toggleVideo: () => Promise<void>;
    toggleSpeaker: () => Promise<void>;
    flipCamera: () => Promise<void>;
    addNewFriend: (friendId: string, name: string) => Promise<void>;
    userId: string;
    localStream: MediaStream | null;
    remoteStream: MediaStream | null;
}

const DirectCommunicationContext = createContext<DirectCommunicationContextValue | null>(null);

export const DirectCommunicationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const dispatch = useAppDispatch();
    const { user } = useAppSelector((state) => state.auth);
    const { friendsList, activeFriendId, isCallActive, activeCallFriend, activeCall, incomingCall, waitingCall, isMuted } = useAppSelector(
        (state) => state.friends
    );
    const { onlinePresenceMap } = useAppSelector((state) => state.social);

    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

    const [guestId, setGuestId] = useState<string>(() => {
        try {
            const stored = localStorage.getItem('vibeon_user_code');
            if (stored && stored.startsWith('anon-')) return stored;
        } catch {
            // Handled safely
        }
        return `anon-guest-${Math.random().toString(36).substring(2, 8)}`;
    });

    useEffect(() => {
        if (!user?.id) {
            guestSessionService.getOrCreateGuestIdentityKey().then(({ guestId: verifiedGuestId }) => {
                setGuestId(verifiedGuestId);
            }).catch((err) => {
                console.warn('[DirectCommunication] Failed to initialize verified guest identity:', err);
            });
        }
    }, [user?.id]);

    const userId = user?.id || guestId;
    const userName = user?.user_metadata?.full_name || (user?.id ? 'Vibe User' : `Guest ${guestId.slice(-4)}`);
    const userIdRef = useRef(userId);
    userIdRef.current = userId;

    const personalChannelRef = useRef<RealtimeChannel | null>(null);
    const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
    const localStreamRef = useRef<MediaStream | null>(null);
    const remoteStreamRef = useRef<MediaStream | null>(null);
    const activeFriendIdRef = useRef<string | null>(activeFriendId);
    activeFriendIdRef.current = activeFriendId;

    // WebRTC Perfect Negotiation state tracking
    const isPolitePeerRef = useRef<boolean>(false);
    const makingOfferRef = useRef<boolean>(false);
    const ignoreOfferRef = useRef<boolean>(false);
    const isSettingRemoteAnswerPendingRef = useRef<boolean>(false);
    const isProcessingOfferRef = useRef<boolean>(false);
    const processingOfferCallIdRef = useRef<string | null>(null);
    const pendingOffersQueueRef = useRef<Array<() => Promise<void>>>([]);
    const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);

    // Call state refs for thread-safe access in closures & event callbacks
    const activeCallRef = useRef(activeCall);
    activeCallRef.current = activeCall;

    const incomingCallRef = useRef(incomingCall);
    incomingCallRef.current = incomingCall;

    const waitingCallRef = useRef(waitingCall);
    waitingCallRef.current = waitingCall;

    const isCallActiveRef = useRef(isCallActive);
    isCallActiveRef.current = isCallActive;
    const callAudioFocusHeldRef = useRef(false);

    const onlinePresenceMapRef = useRef(onlinePresenceMap);
    onlinePresenceMapRef.current = onlinePresenceMap;

    const ringingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const incomingRingingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const iceRestartAttemptsRef = useRef(0);
    const qualityIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const lastOutboundBytesRef = useRef<{ bytes: number; timestamp: number } | null>(null);
    const networkHandlersRef = useRef<{ online: () => void; offline: () => void; visible: () => void } | null>(null);
    const foregroundWarningCallRef = useRef<string | null>(null);

    // Cryptographically collision-resistant callId generator
    const generateCallId = (): string => {
        if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.randomUUID === 'function') {
            return `call-${window.crypto.randomUUID()}`;
        }
        return `call-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
    };

    const promoteQueuedCall = useCallback(() => {
        const queued = waitingCallRef.current;
        if (!queued || incomingCallRef.current) return;
        dispatch(promoteWaitingCall());
        waitingCallRef.current = null;
        incomingCallRef.current = queued;
    }, [dispatch]);

    const clearTimers = useCallback(() => {
        if (ringingTimeoutRef.current) {
            clearTimeout(ringingTimeoutRef.current);
            ringingTimeoutRef.current = null;
        }
        if (incomingRingingTimeoutRef.current) {
            clearTimeout(incomingRingingTimeoutRef.current);
            incomingRingingTimeoutRef.current = null;
        }
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = null;
        }
        soundService.stopIncomingCallRingtone();
        soundService.stopOutgoingCallRingback();
    }, []);

    // Managed outbound channel map with 30s idle disposal timeout
    const outboundChannelsRef = useRef<Map<string, {
        channel: RealtimeChannel;
        idleTimer: NodeJS.Timeout | null;
        subscriptionPromise: Promise<void> | null;
    }>>(new Map());

    // Messages wait here until the peer's public key has been exchanged.
    // Message bodies are never sent in plaintext during a new-key handshake.
    const pendingEncryptedMessagesRef = useRef<Map<string, DirectMessage[]>>(new Map());
    const pendingKeyExchangeRequestsRef = useRef<Map<string, Set<string>>>(new Map());

    // Sign complete message envelope if sender is an unauthenticated guest
    const enrichPayloadWithGuestEnvelope = useCallback(async (targetUserId: string, event: string, payload: any) => {
        if (!user?.id && userId.startsWith('anon-') && (event === 'direct_signal' || event === 'direct_key_exchange')) {
            try {
                // Authenticate the ECDH public key as well as WebRTC signaling for guests.
                const isKeyExchange = event === 'direct_key_exchange';
                const signedEnvelope = await guestSessionService.signSignalingEnvelope({
                    callId: payload.callId || payload.requestId || '',
                    recipientId: targetUserId,
                    signalType: isKeyExchange ? 'direct_key_exchange' : (payload.signalType || ''),
                    callType: payload.callType,
                    data: isKeyExchange ? { type: payload.type, publicKeyJwk: payload.publicKeyJwk } : (payload.sdp || payload.candidate || null),
                });
                return {
                    ...payload,
                    signedEnvelope,
                };
            } catch (err) {
                console.warn('[DirectCommunication] Failed to sign signaling envelope:', err);
            }
        }
        return payload;
    }, [user?.id, userId]);

    // One in-flight subscription per recipient. Concurrent message, ACK, key-exchange
    // and call-signalling sends share the same promise instead of racing subscribe().
    const sendToUser = useCallback(async (targetUserId: string, event: string, payload: any) => {
        const targetChannelName = `user:${targetUserId}`;
        let entry = outboundChannelsRef.current.get(targetUserId);

        if (entry?.idleTimer) {
            clearTimeout(entry.idleTimer);
            entry.idleTimer = null;
        }

        if (!entry) {
            entry = {
                channel: supabase.channel(targetChannelName),
                idleTimer: null,
                subscriptionPromise: null,
            };
            outboundChannelsRef.current.set(targetUserId, entry);
        }

        const ensureSubscribed = async (): Promise<void> => {
            if (entry!.channel.state === 'joined') return;
            if (entry!.subscriptionPromise) return entry!.subscriptionPromise;

            entry!.subscriptionPromise = (async () => {
                let lastError: Error = new Error(`Realtime channel ${targetChannelName} failed to subscribe`);
                for (let attempt = 0; attempt < 3; attempt += 1) {
                    const channel = entry!.channel;
                    try {
                        console.info('[Realtime] Starting outbound channel subscription', {
                            targetUserId,
                            attempt: attempt + 1,
                            maxAttempts: 3,
                            online: typeof navigator !== 'undefined' ? navigator.onLine : null,
                        });
                        const status = await new Promise<string>((resolve, reject) => {
                            let settled = false;
                            const timeout = setTimeout(() => {
                                if (!settled) {
                                    settled = true;
                                    console.warn('[Realtime] Outbound channel subscription timed out', {
                                        targetUserId,
                                        attempt: attempt + 1,
                                        channelState: channel.state,
                                        online: typeof navigator !== 'undefined' ? navigator.onLine : null,
                                    });
                                    reject(new Error(`Realtime channel ${targetChannelName} subscription timed out`));
                                }
                            }, 10000);
                            channel.subscribe((nextStatus, channelError) => {
                                if (nextStatus === 'SUBSCRIBED') {
                                    console.info('[Realtime] Outbound channel subscribed', {
                                        targetUserId,
                                        attempt: attempt + 1,
                                        channelState: channel.state,
                                    });
                                } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(nextStatus)) {
                                    console.warn('[Realtime] Outbound channel subscription rejected', {
                                        targetUserId,
                                        attempt: attempt + 1,
                                        status: nextStatus,
                                        channelState: channel.state,
                                        online: typeof navigator !== 'undefined' ? navigator.onLine : null,
                                        error: channelError instanceof Error
                                            ? { name: channelError.name, message: channelError.message, stack: channelError.stack }
                                            : channelError ? String(channelError) : null,
                                    });
                                }
                                if (settled) return;
                                if (nextStatus === 'SUBSCRIBED') {
                                    settled = true;
                                    clearTimeout(timeout);
                                    resolve(nextStatus);
                                } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(nextStatus)) {
                                    settled = true;
                                    clearTimeout(timeout);
                                    const detail = channelError instanceof Error
                                        ? `: ${channelError.name}: ${channelError.message}`
                                        : '';
                                    reject(new Error(`Realtime channel ${targetChannelName} did not subscribe: ${nextStatus}${detail}`));
                                }
                            });
                        });
                        if (status === 'SUBSCRIBED') return;
                    } catch (error) {
                        lastError = error instanceof Error ? error : new Error(String(error));
                        try {
                            channel.unsubscribe();
                            await supabase.removeChannel(channel);
                        } catch (cleanupError) {
                            console.debug('[Realtime] Failed to dispose errored outbound channel:', cleanupError);
                        }

                        if (attempt < 2) {
                            const backoff = 300 * (2 ** attempt) + Math.floor(Math.random() * 200);
                            await new Promise((resolve) => setTimeout(resolve, backoff));
                            entry!.channel = supabase.channel(targetChannelName);
                        }
                    }
                }
                outboundChannelsRef.current.delete(targetUserId);
                throw lastError;
            })().finally(() => {
                if (entry) entry.subscriptionPromise = null;
            });

            return entry!.subscriptionPromise!;
        };

        try {
            await ensureSubscribed();
            const enrichedPayload = await enrichPayloadWithGuestEnvelope(targetUserId, event, payload);
            const sendStatus = await entry.channel.send({
                type: 'broadcast',
                event,
                payload: enrichedPayload,
            });

            if (sendStatus !== 'ok') {
                throw new Error(`Realtime broadcast ${event} to ${targetUserId} returned ${sendStatus}`);
            }
            return true;
        } catch (error) {
            console.warn(`[Realtime] Failed to send ${event} to ${targetUserId}:`, error);
            return false;
        } finally {
            if (outboundChannelsRef.current.get(targetUserId) === entry) {
                if (entry.idleTimer) clearTimeout(entry.idleTimer);
                entry.idleTimer = setTimeout(() => {
                    if (outboundChannelsRef.current.get(targetUserId) !== entry) return;
                    if (entry!.subscriptionPromise) return;
                    try {
                        entry!.channel.unsubscribe();
                        supabase.removeChannel(entry!.channel);
                    } catch (cleanupError) {
                        console.warn('[Realtime] Outbound channel cleanup error:', cleanupError);
                    }
                    outboundChannelsRef.current.delete(targetUserId);
                }, 30000);
            }
        }
    }, [enrichPayloadWithGuestEnvelope]);

    // Send only after a peer key is available. This is shared by normal sends and
    // the key-exchange completion path so both paths enforce identical encryption.
    const sendEncryptedDirectMessage = useCallback(async (friendId: string, msg: DirectMessage): Promise<boolean> => {
        try {
            const encrypted = await e2eeService.encryptMessage(friendId, msg.text);
            const sent = await sendToUser(friendId, 'direct_message', {
                id: msg.id,
                senderId: msg.senderId,
                senderName: msg.senderName,
                text: '',
                encrypted,
                timestamp: msg.timestamp,
                seq: msg.seq,
            });
            if (sent) {
                await updateDirectMessageStatusLocal(msg.id, 'sent');
                // A successful broadcast is not proof of recipient delivery.
                // Keep the durable outbox entry until the recipient ACKs.
                await recordPendingMessageAttemptLocal(msg.id);
                dispatch(updateMessageStatus({ friendId, messageId: msg.id, status: 'sent' }));
            } else {
                await recordPendingMessageAttemptLocal(msg.id, 'Realtime send was not accepted');
            }
            return sent;
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            if (reason.includes('Verify this contact identity fingerprint')) {
                // Identity verification is a user action, not a transient transport
                // failure. Park this delivery until the fingerprint is confirmed.
                await blockPendingMessageDeliveryLocal(msg.id, reason);
                console.info('[DirectComms] Delivery paused pending contact identity verification:', friendId);
            } else {
                console.error('[DirectComms] Encrypted message delivery failed:', error);
            }
            return false;
        }
    }, [dispatch, sendToUser]);

    // Cleanup all outbound channels on unmount
    useEffect(() => {
        return () => {
            outboundChannelsRef.current.forEach((entry) => {
                if (entry.idleTimer) clearTimeout(entry.idleTimer);
                try {
                    entry.channel.unsubscribe();
                    supabase.removeChannel(entry.channel);
                } catch {
                    // ignore
                }
            });
            outboundChannelsRef.current.clear();
        };
    }, []);

    // Initial load of local friends
    useEffect(() => {
        getFriendsLocal().then((list) => {
            dispatch(setFriendsList(list));
        });
    }, [dispatch]);

    // Initial load of messages and notify friend of 'seen' when active friend changes
    useEffect(() => {
        if (activeFriendId) {
            getDirectMessagesLocal(activeFriendId).then(async (messages) => {
                dispatch({
                    type: 'friends/setDirectMessages',
                    payload: { friendId: activeFriendId, messages },
                });
                sendToUser(activeFriendId, 'message_seen', {
                    senderId: userId,
                    timestamp: Date.now(),
                });
            });
        }
    }, [activeFriendId, dispatch, sendToUser, userId]);

    // Persist incoming calls that never become an active WebRTC call.
    const logIncomingCall = useCallback((
        call: { callId: string; callerId: string; callerName: string; callType: CallType; receivedAt?: number },
        outcome: CallOutcome
    ) => {
        const logEntry: CallLogEntry = {
            id: `log-${call.callId}`,
            callId: call.callId,
            peerId: call.callerId,
            peerName: call.callerName,
            direction: 'incoming',
            outcome,
            callType: call.callType,
            startedAt: call.receivedAt || Date.now(),
            durationSeconds: 0,
        };
        saveCallLogLocal(logEntry).catch((err) => console.warn('Error saving incoming call log:', err));
    }, []);

    // Idempotent resource cleanup with Call History logging
    const cleanupCallResources = useCallback((targetCallId?: string, outcomeOverride?: 'connected' | 'missed' | 'declined' | 'busy' | 'cancelled') => {
        // Ignore late signals/timeouts for a call that is no longer active or incoming.
        // A stale call ID must never tear down a newer call's peer connection.
        if (targetCallId && activeCallRef.current?.callId !== targetCallId && incomingCallRef.current?.callId !== targetCallId) return;
        clearTimers();
        const pendingIncoming = incomingCallRef.current;
        if (pendingIncoming && (!targetCallId || pendingIncoming.callId === targetCallId)) {
            logIncomingCall(pendingIncoming, 'cancelled');
            incomingCallRef.current = null;
        }
        iceRestartAttemptsRef.current = 0;
        lastOutboundBytesRef.current = null;
        pendingOffersQueueRef.current = [];
        pendingIceCandidatesRef.current = [];
        isProcessingOfferRef.current = false;
        processingOfferCallIdRef.current = null;
        makingOfferRef.current = false;
        isSettingRemoteAnswerPendingRef.current = false;
        ignoreOfferRef.current = false;

        const active = activeCallRef.current;
        if (active && (!targetCallId || active.callId === targetCallId)) {
            const duration = active.connectedAt ? Math.max(0, Math.floor((Date.now() - active.connectedAt) / 1000)) : 0;
            const outcome = outcomeOverride || (active.connectedAt ? 'connected' : (active.isIncoming ? 'missed' : 'cancelled'));

            const logEntry: CallLogEntry = {
                id: `log-${active.callId}`,
                callId: active.callId,
                peerId: active.friendId,
                peerName: active.friendName,
                direction: active.isIncoming ? 'incoming' : 'outgoing',
                outcome,
                callType: active.callType,
                startedAt: active.startedAt || Date.now(),
                durationSeconds: duration,
            };

            saveCallLogLocal(logEntry).catch((err) => console.warn('Error saving call log:', err));
        }

        if (qualityIntervalRef.current) {
            clearInterval(qualityIntervalRef.current);
            qualityIntervalRef.current = null;
        }
        if (networkHandlersRef.current && typeof window !== 'undefined') {
            window.removeEventListener('online', networkHandlersRef.current.online);
            window.removeEventListener('offline', networkHandlersRef.current.offline);
            document.removeEventListener('visibilitychange', networkHandlersRef.current.visible);
            networkHandlersRef.current = null;
        }
        if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach((t) => {
                try {
                    t.stop();
                } catch (e) {
                    console.warn('Error stopping local track:', e);
                }
            });
            localStreamRef.current = null;
            setLocalStream(null);
        }

        remoteStreamRef.current = null;
        setRemoteStream(null);
        persistentAudioManager.stop();

        if (peerConnectionRef.current) {
            try {
                peerConnectionRef.current.onicecandidate = null;
                peerConnectionRef.current.ontrack = null;
                peerConnectionRef.current.oniceconnectionstatechange = null;
                peerConnectionRef.current.onconnectionstatechange = null;
                peerConnectionRef.current.onnegotiationneeded = null;
                peerConnectionRef.current.close();
            } catch (e) {
                console.warn('Error closing peer connection:', e);
            }
            peerConnectionRef.current = null;
        }

        dispatch(endDirectCall(targetCallId ? { callId: targetCallId } : undefined));
        dispatch(setCallQuality(null));
        promoteQueuedCall();
        nativeCallNotificationService.stopForegroundCall();
    }, [clearTimers, dispatch, promoteQueuedCall, logIncomingCall]);

    // Setup RTCPeerConnection instance helper with Perfect Negotiation support
    const getOrCreatePeerConnection = useCallback((targetId: string, currentCallId: string) => {
        if (peerConnectionRef.current) return peerConnectionRef.current;

        // In Perfect Negotiation, the polite peer is deterministically the one with smaller userId
        isPolitePeerRef.current = userId < targetId;

        // Obtain initial ICE configuration with TURN relays immediately so iceTransportPolicy: 'relay' never fails
        const initialIce = iceServerService.getInitialIceServers();

        const pc = new RTCPeerConnection({
            iceServers: initialIce.iceServers,
            iceTransportPolicy: initialIce.iceTransportPolicy,
        });

        // Asynchronously update configuration with fresh dynamic ICE servers if available
        iceServerService.getIceServers().then((config) => {
            try {
                if (pc.setConfiguration && pc.signalingState !== 'closed') {
                    pc.setConfiguration({
                        iceServers: config.iceServers,
                        iceTransportPolicy: config.iceTransportPolicy,
                    });
                }
            } catch (configErr) {
                console.warn('[WebRTC] setConfiguration refresh error:', configErr);
            }
        });

        if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach((track) => {
                pc.addTrack(track, localStreamRef.current!);
            });
        }

        // WebRTC Perfect Negotiation onnegotiationneeded handler
        pc.onnegotiationneeded = async () => {
            try {
                if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== currentCallId) return;
                makingOfferRef.current = true;
                const offer = await pc.createOffer();
                if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== currentCallId || pc.signalingState !== 'stable') return;
                await pc.setLocalDescription(offer);
                if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== currentCallId) return;

                await sendToUser(targetId, 'direct_signal', {
                    callId: currentCallId,
                    senderId: userId,
                    senderName: userName,
                    signalType: 'offer',
                    sdp: pc.localDescription,
                });
            } catch (err) {
                console.warn('onnegotiationneeded error:', err);
            } finally {
                if (peerConnectionRef.current === pc) makingOfferRef.current = false;
            }
        };

        pc.onicecandidate = (event) => {
            if (event.candidate && peerConnectionRef.current === pc && activeCallRef.current?.callId === currentCallId) {
                sendToUser(targetId, 'direct_signal', {
                    callId: currentCallId,
                    senderId: userId,
                    senderName: userName,
                    signalType: 'ice-candidate',
                    candidate: event.candidate,
                });
            }
        };

        pc.ontrack = (event) => {
            if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== currentCallId) return;
            const stream = (event.streams && event.streams[0])
                ? event.streams[0]
                : new MediaStream([event.track]);

            remoteStreamRef.current = stream;
            setRemoteStream(stream);

            // Handle audio routing
            if (event.track.kind === 'audio') {
                event.track.enabled = true;
                persistentAudioManager.attachStream(stream);
            }

            // Handle video track events
            if (event.track.kind === 'video') {
                dispatch(setRemoteVideoEnabled(event.track.enabled && !event.track.muted));

                event.track.onmute = () => {
                    dispatch(setRemoteVideoEnabled(false));
                };
                event.track.onunmute = () => {
                    dispatch(setRemoteVideoEnabled(true));
                };
                event.track.onended = () => {
                    dispatch(setRemoteVideoEnabled(false));
                };
            }
        };

        const attemptIceRestart = async () => {
            if (isPeerConnectionClosed(pc) || peerConnectionRef.current !== pc ||
                iceRestartAttemptsRef.current >= MAX_ICE_RESTART_ATTEMPTS) return;

            // ICE restart is another offer. Serialize it with Perfect Negotiation so a network
            // change cannot race an in-flight local/remote offer and corrupt signaling state.
            if (makingOfferRef.current || isSettingRemoteAnswerPendingRef.current || pc.signalingState !== 'stable') {
                scheduleIceRestart();
                return;
            }

            iceRestartAttemptsRef.current += 1;
            dispatch(updateCallStatus({ status: 'reconnecting', callId: currentCallId }));
            try {
                const freshConfig = await iceServerService.getIceServers();
                if (isPeerConnectionClosed(pc) || peerConnectionRef.current !== pc) return;
                // Re-check after the async TURN refresh: an ordinary negotiation may have
                // started while credentials were loading.
                if (makingOfferRef.current || pc.signalingState !== 'stable' || isSettingRemoteAnswerPendingRef.current) {
                    scheduleIceRestart();
                    return;
                }

                pc.setConfiguration({
                    iceServers: freshConfig.iceServers,
                    iceTransportPolicy: freshConfig.iceTransportPolicy,
                });
                makingOfferRef.current = true;
                const offer = await pc.createOffer({ iceRestart: true });
                if (isPeerConnectionClosed(pc) || peerConnectionRef.current !== pc) return;
                if (pc.signalingState !== 'stable' || isSettingRemoteAnswerPendingRef.current) {
                    scheduleIceRestart();
                    return;
                }

                await pc.setLocalDescription(offer);
                await sendToUser(targetId, 'direct_signal', {
                    callId: currentCallId,
                    senderId: userId,
                    senderName: userName,
                    signalType: 'offer',
                    sdp: pc.localDescription,
                });
                if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
                reconnectTimeoutRef.current = setTimeout(() => {
                    reconnectTimeoutRef.current = null;
                    if (peerConnectionRef.current === pc &&
                        !['connected', 'completed'].includes(pc.iceConnectionState)) {
                        if (iceRestartAttemptsRef.current >= MAX_ICE_RESTART_ATTEMPTS) {
                            dispatch(showToast({ message: 'The network is still unstable. Try switching networks or ending the call.', type: 'error' }));
                        } else {
                            scheduleIceRestart(true);
                        }
                    }
                }, 9000);
            } catch (error) {
                console.warn('[WebRTC] ICE restart attempt failed:', error);
                if (iceRestartAttemptsRef.current < MAX_ICE_RESTART_ATTEMPTS && !reconnectTimeoutRef.current) {
                    reconnectTimeoutRef.current = setTimeout(() => {
                        reconnectTimeoutRef.current = null;
                        void attemptIceRestart();
                    }, getIceRestartDelay(iceRestartAttemptsRef.current));
                } else if (iceRestartAttemptsRef.current >= MAX_ICE_RESTART_ATTEMPTS) {
                    dispatch(showToast({ message: 'Unable to restore the call connection. End the call and try again.', type: 'error' }));
                }
            } finally {
                if (peerConnectionRef.current === pc) makingOfferRef.current = false;
            }
        };

        const scheduleIceRestart = (immediate = false) => {
            if (reconnectTimeoutRef.current || iceRestartAttemptsRef.current >= MAX_ICE_RESTART_ATTEMPTS) return;
            reconnectTimeoutRef.current = setTimeout(() => {
                reconnectTimeoutRef.current = null;
                void attemptIceRestart();
            }, immediate ? 0 : getIceRestartDelay(iceRestartAttemptsRef.current + 1));
        };

        pc.oniceconnectionstatechange = () => {
            const state = pc.iceConnectionState;
            if (state === 'connected' || state === 'completed') {
                if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
                reconnectTimeoutRef.current = null;
                iceRestartAttemptsRef.current = 0;
                dispatch(updateCallStatus({ status: 'connected', callId: currentCallId }));
            } else if (state === 'disconnected') {
                dispatch(updateCallStatus({ status: 'reconnecting', callId: currentCallId }));
                scheduleIceRestart();
            } else if (state === 'failed') {
                dispatch(updateCallStatus({ status: 'reconnecting', callId: currentCallId }));
                scheduleIceRestart(true);
            }
        };

        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') {
                iceRestartAttemptsRef.current = 0;
                dispatch(updateCallStatus({ status: 'connected', callId: currentCallId }));
            } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
                dispatch(updateCallStatus({ status: 'reconnecting', callId: currentCallId }));
                scheduleIceRestart(pc.connectionState === 'failed');
            }
        };

        const handleNetworkOnline = () => {
            if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = null;
            scheduleIceRestart(true);
        };
        const handleNetworkOffline = () => dispatch(updateCallStatus({ status: 'reconnecting', callId: currentCallId }));
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible' && !['connected', 'completed'].includes(pc.iceConnectionState)) {
                if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
                reconnectTimeoutRef.current = null;
                scheduleIceRestart(true);
            }
        };
        if (typeof window !== 'undefined') {
            networkHandlersRef.current = { online: handleNetworkOnline, offline: handleNetworkOffline, visible: handleVisibilityChange };
            window.addEventListener('online', handleNetworkOnline);
            window.addEventListener('offline', handleNetworkOffline);
            document.addEventListener('visibilitychange', handleVisibilityChange);
        }

        if (qualityIntervalRef.current) clearInterval(qualityIntervalRef.current);
        qualityIntervalRef.current = setInterval(async () => {
            if (isPeerConnectionClosed(pc) || peerConnectionRef.current !== pc) return;
            try {
                const stats = await pc.getStats();
                // A getStats promise can settle after the call was ended or replaced.
                if (isPeerConnectionClosed(pc) || peerConnectionRef.current !== pc) return;
                let rttMs: number | null = null;
                let jitterMs: number | null = null;
                let packetsLost = 0;
                let packetsReceived = 0;
                let bitrateKbps: number | null = null;
                let outboundBytes: number | null = null;
                let outboundTimestamp: number | null = null;

                stats.forEach((stat: any) => {
                    if (stat.type === 'candidate-pair' && (stat.selected || (stat.nominated && stat.state === 'succeeded'))) {
                        if (typeof stat.currentRoundTripTime === 'number') rttMs = stat.currentRoundTripTime * 1000;
                    }
                    if (stat.type === 'remote-inbound-rtp' && typeof stat.roundTripTime === 'number') {
                        rttMs = stat.roundTripTime * 1000;
                    }
                    if (stat.type === 'inbound-rtp' && !stat.isRemote) {
                        if (typeof stat.jitter === 'number') jitterMs = stat.jitter * 1000;
                        packetsLost += Math.max(0, stat.packetsLost || 0);
                        packetsReceived += Math.max(0, stat.packetsReceived || 0);
                    }
                    if (stat.type === 'outbound-rtp' && !stat.isRemote && typeof stat.bytesSent === 'number') {
                        outboundBytes = (outboundBytes || 0) + stat.bytesSent;
                        outboundTimestamp = stat.timestamp;
                    }
                });

                if (outboundBytes !== null && outboundTimestamp !== null) {
                    const previous = lastOutboundBytesRef.current;
                    if (previous && outboundTimestamp > previous.timestamp && outboundBytes >= previous.bytes) {
                        bitrateKbps = ((outboundBytes - previous.bytes) * 8) /
                            (outboundTimestamp - previous.timestamp);
                    }
                    lastOutboundBytesRef.current = { bytes: outboundBytes, timestamp: outboundTimestamp };
                }
                const packetLossPercent = packetsLost + packetsReceived > 0
                    ? (packetsLost / (packetsLost + packetsReceived)) * 100
                    : null;
                dispatch(setCallQuality(classifyCallQuality({ rttMs, jitterMs, packetLossPercent, bitrateKbps })));
            } catch (error) {
                console.debug('[WebRTC] getStats quality sample unavailable:', error);
            }
        }, 3000);

        peerConnectionRef.current = pc;
        return pc;
    }, [userId, userName, sendToUser, dispatch, cleanupCallResources]);

    // Main signaling listener on personal channel
    useEffect(() => {
        const channelName = `user:${userId}`;
        const channel = supabase.channel(channelName, {
            config: {
                broadcast: { ack: false, self: false },
            },
        });

        channel
            .on('broadcast', { event: 'direct_key_exchange' }, async ({ payload }) => {
                const exchange = payload as {
                    senderId?: string;
                    senderName?: string;
                    publicKeyJwk?: JsonWebKey;
                    requestId?: string;
                    type?: 'request' | 'response';
                    signedEnvelope?: Awaited<ReturnType<typeof guestSessionService.signSignalingEnvelope>>;
                };
                if (!exchange?.senderId || !exchange.publicKeyJwk || !exchange.requestId) return;
                if (exchange.senderId === userId) return;
                if (exchange.type !== 'request' && exchange.type !== 'response') return;

                // Responses must match a request issued by this live session. This
                // prevents stale/replayed broadcasts from triggering queued sends.
                if (exchange.type === 'response') {
                    const outstanding = pendingKeyExchangeRequestsRef.current.get(exchange.senderId);
                    if (!outstanding?.has(exchange.requestId)) {
                        console.info('[DirectComms] Ignored unsolicited or stale key-exchange response:', exchange.senderId);
                        return;
                    }
                    outstanding.delete(exchange.requestId);
                    if (outstanding.size === 0) pendingKeyExchangeRequestsRef.current.delete(exchange.senderId);
                }

                if (exchange.senderId.startsWith('anon-')) {
                    if (!exchange.signedEnvelope) {
                        console.warn('[DirectComms] Dropped unauthenticated guest key exchange:', exchange.senderId);
                        return;
                    }
                    const verified = await guestSessionService.verifySignalingEnvelope(
                        exchange.signedEnvelope,
                        userId,
                        'direct_key_exchange',
                        { type: exchange.type, publicKeyJwk: exchange.publicKeyJwk }
                    );
                    if (
                        !verified.isValid ||
                        exchange.signedEnvelope.envelope.senderId !== exchange.senderId ||
                        exchange.signedEnvelope.envelope.callId !== exchange.requestId
                    ) {
                        console.warn('[DirectComms] Dropped forged or replayed guest key exchange:', exchange.senderId, verified.reason);
                        return;
                    }
                }

                const blocked = await isUserBlockedLocal(exchange.senderId);
                if (blocked) {
                    console.info('[DirectComms] Ignored key exchange from blocked user:', exchange.senderId);
                    return;
                }

                try {
                    const result = await e2eeService.recordPeerPublicKey(exchange.senderId, exchange.publicKeyJwk);
                    window.dispatchEvent(new Event('vibeon:peer-key-updated'));
                    if (result.status === 'changed') {
                        console.warn('[DirectComms] Refusing key exchange because peer identity key changed:', exchange.senderId);
                        dispatch(showToast({
                            message: `Security notice: ${exchange.senderName || 'Contact'} identity key changed. Compare the new fingerprint in this chat before messaging.`,
                            type: 'error',
                        }));
                        return;
                    }

                    if (result.status === 'new') {
                        dispatch(showToast({
                            message: `Verify ${exchange.senderName || 'this contact'}'s encryption fingerprint in this chat before sending or reading encrypted messages.`,
                            type: 'info',
                        }));
                    }

                    if (exchange.type === 'request') {
                        const identity = await e2eeService.getOrCreateLocalIdentity();
                        await sendToUser(exchange.senderId, 'direct_key_exchange', {
                            type: 'response',
                            senderId: userId,
                            senderName: userName,
                            publicKeyJwk: identity.publicKeyJwk,
                            requestId: exchange.requestId,
                        });
                    }

                    // A response means the peer key is now pinned locally. Flush messages
                    // queued while encryption was unavailable.
                    if (exchange.type === 'response') {
                        const queued = pendingEncryptedMessagesRef.current.get(exchange.senderId) || [];
                        const remaining: DirectMessage[] = [];
                        for (const pendingMessage of queued) {
                            if (!(await sendEncryptedDirectMessage(exchange.senderId, pendingMessage))) {
                                remaining.push(pendingMessage);
                            }
                        }
                        if (remaining.length > 0) {
                            pendingEncryptedMessagesRef.current.set(exchange.senderId, remaining);
                        } else {
                            pendingEncryptedMessagesRef.current.delete(exchange.senderId);
                        }
                        window.dispatchEvent(new Event('vibeon:outbox-changed'));
                    }
                } catch (error) {
                    console.error('[DirectComms] Public-key exchange failed:', error);
                }
            })
            .on('broadcast', { event: 'direct_message' }, async ({ payload }) => {
                const incomingPayload = payload as {
                    id: string;
                    senderId: string;
                    senderName: string;
                    text?: string;
                    encrypted?: EncryptedPayload;
                    timestamp: number;
                    seq?: number;
                };

                if (!incomingPayload?.senderId) return;

                // Check blocklist
                const isBlocked = await isUserBlockedLocal(incomingPayload.senderId);
                if (isBlocked) {
                    console.info('[DirectComms] Dropped direct_message from blocked user:', incomingPayload.senderId);
                    return;
                }

                // Sequence Replay and Duplicate Message Defense:
                // Check if message ID already exists or if sequence number is regressive
                const replayCheck = await isMessageReplayOrDuplicateLocal(
                    incomingPayload.senderId,
                    incomingPayload.id,
                    incomingPayload.seq,
                    incomingPayload.senderId
                );

                if (replayCheck.isDuplicate) {
                    // ACK duplicate deliveries again: the original ACK may have been
                    // lost, and the sender correctly retains the message in its outbox.
                    const alreadyViewing = activeFriendIdRef.current === incomingPayload.senderId;
                    void sendToUser(incomingPayload.senderId, alreadyViewing ? 'message_seen' : 'message_ack', {
                        messageId: incomingPayload.id,
                        senderId: userId,
                        timestamp: Date.now(),
                    });
                    return;
                }

                if (replayCheck.isReplay) {
                    console.warn(
                        `[DirectComms] Dropping replayed or out-of-order message from ${incomingPayload.senderId}. Incoming seq ${incomingPayload.seq} <= last seen ${replayCheck.maxSeq}`
                    );
                    return;
                }

                // Cryptographic Key Change Detection & Verification:
                // If message provides sender's public key (root or inside encrypted payload), record it safely
                const senderPubJwk = (incomingPayload as any).senderPublicKey || incomingPayload.encrypted?.senderPublicKey;
                let keyChangedAlert = false;

                if (senderPubJwk) {
                    const keyComparison = await e2eeService.recordPeerPublicKey(incomingPayload.senderId, senderPubJwk);
                    window.dispatchEvent(new Event('vibeon:peer-key-updated'));
                    if (keyComparison.status === 'changed') {
                        keyChangedAlert = true;
                        console.warn(
                            `[DirectComms] Security Alert: Peer ${incomingPayload.senderId} public key has changed! ` +
                            `Old: ${keyComparison.oldFingerprint.slice(0, 8)}..., New: ${keyComparison.newFingerprint.slice(0, 8)}...`
                        );
                        dispatch(showToast({
                            message: `Security notice: ${incomingPayload.senderName || 'Contact'} identity key has changed.`,
                            type: 'info',
                        }));
                    }
                }

                // Direct messages must be encrypted. Never downgrade to a plaintext
                // body when verification or decryption fails.
                let decryptedText: string;
                if (!incomingPayload.encrypted) {
                    console.warn('[DirectComms] Blocked a plaintext direct message:', incomingPayload.senderId);
                    decryptedText = '🔒 [Unencrypted message blocked by security policy]';
                } else {
                    try {
                        decryptedText = await e2eeService.decryptMessage(incomingPayload.senderId, incomingPayload.encrypted);
                    } catch (decErr) {
                        const reason = decErr instanceof Error ? decErr.message : String(decErr);
                        if (reason.includes('not verified')) {
                            // Do not ACK or persist this message yet. The sender's
                            // durable outbox will retry after the recipient verifies
                            // the fingerprint, allowing the ciphertext to be decrypted.
                            dispatch(showToast({
                                message: `Encrypted message from ${incomingPayload.senderName || 'contact'} is waiting for identity verification.`,
                                type: 'info',
                            }));
                            return;
                        }
                        console.warn('[DirectComms] Encrypted message could not be authenticated or decrypted:', decErr);
                        decryptedText = '🔒 [Encrypted message could not be decrypted]';
                    }
                }

                if (keyChangedAlert) {
                    decryptedText = `⚠️ [Security notice: Sender's cryptographic key changed]\n${decryptedText}`;
                }

                const currentFriends = await getFriendsLocal();
                if (!currentFriends.some((f) => f.id === incomingPayload.senderId)) {
                    const newContact: Friend = {
                        id: incomingPayload.senderId,
                        name: incomingPayload.senderName || 'Friend',
                        addedAt: Date.now(),
                    };
                    await saveFriendLocal(newContact);
                    const updated = await getFriendsLocal();
                    dispatch(setFriendsList(updated));
                }

                const isCurrentlyChatting = activeFriendIdRef.current === incomingPayload.senderId;
                const statusOnReceipt = isCurrentlyChatting ? 'seen' : 'delivered';

                const localMsg: DirectMessage = {
                    id: incomingPayload.id,
                    friendId: incomingPayload.senderId,
                    senderId: incomingPayload.senderId,
                    senderName: incomingPayload.senderName || 'Friend',
                    text: decryptedText,
                    timestamp: incomingPayload.timestamp || Date.now(),
                    seq: incomingPayload.seq,
                    status: statusOnReceipt,
                };
                await saveDirectMessageLocal(localMsg);
                dispatch(addDirectMessage(localMsg));

                // Play incoming message notification sound (throttled, never on own messages)
                soundService.playMessageSound();

                sendToUser(incomingPayload.senderId, isCurrentlyChatting ? 'message_seen' : 'message_ack', {
                    messageId: incomingPayload.id,
                    senderId: userId,
                    timestamp: Date.now(),
                });
            })
            .on('broadcast', { event: 'message_ack' }, async ({ payload }) => {
                const { messageId, senderId } = payload;
                await updateDirectMessageStatusLocal(messageId, 'delivered');
                await removePendingMessageDeliveryLocal(messageId);
                dispatch(updateMessageStatus({ friendId: senderId, messageId, status: 'delivered' }));
            })
            .on('broadcast', { event: 'message_seen' }, async ({ payload }) => {
                const { messageId, senderId } = payload;
                if (messageId) {
                    await updateDirectMessageStatusLocal(messageId, 'seen');
                    await removePendingMessageDeliveryLocal(messageId);
                    dispatch(updateMessageStatus({ friendId: senderId, messageId, status: 'seen' }));
                } else if (senderId) {
                    await updateDirectMessagesStatusByFriendLocal(senderId, 'seen');
                    await removePendingMessageDeliveriesForFriendLocal(senderId);
                    dispatch(markFriendMessagesSeen({ friendId: senderId }));
                }
            })
            .on('broadcast', { event: 'direct_signal' }, async ({ payload }) => {
                const { callId, senderId, senderName, signalType, sdp, candidate, callType = 'audio', signedEnvelope } = payload;

                if (!senderId || !signalType) return;

                // Cryptographic Guest Identity, Message Envelope & Replay Verification
                if (senderId.startsWith('anon-')) {
                    if (!signedEnvelope) {
                        console.warn('[DirectComms] Dropped direct_signal from unverified guest (missing signedEnvelope):', senderId);
                        return;
                    }
                    // Evaluate exact media data matching what sender signed
                    const actualData = sdp || candidate || null;
                    const verifyResult = await guestSessionService.verifySignalingEnvelope(
                        signedEnvelope,
                        userId, // expected recipientId is us!
                        signalType,
                        actualData
                    );
                    if (!verifyResult.isValid) {
                        console.warn(`[DirectComms] Dropped forged/tampered/replayed guest signal from ${senderId}:`, verifyResult.reason);
                        return;
                    }
                }

                // Check blocklist for signaling
                const isBlocked = await isUserBlockedLocal(senderId);
                if (isBlocked) {
                    console.info('[DirectComms] Dropped direct_signal from blocked user:', senderId);
                    if (signalType === 'call-request') {
                        sendToUser(senderId, 'direct_signal', {
                            callId,
                            senderId: userId,
                            senderName: userName,
                            signalType: 'call-declined',
                        });
                    }
                    return;
                }

                // Handle incoming call request
                if (signalType === 'call-request') {
                    const isBusy = (isCallActiveRef.current && activeCallRef.current?.status !== 'ended') ||
                                   (incomingCallRef.current && incomingCallRef.current.callId !== callId);

                    // Glare resolution: simultaneous calls
                    if (isCallActiveRef.current && activeCallRef.current?.status === 'ringing' && activeCallRef.current.friendId === senderId) {
                        if (userId > senderId) {
                            sendToUser(senderId, 'direct_signal', {
                                callId,
                                senderId: userId,
                                senderName: userName,
                                signalType: 'call-busy',
                            });
                            return;
                        } else {
                            cleanupCallResources(activeCallRef.current.callId);
                        }
                    } else if (isBusy) {
                        const canWait = Boolean(activeCallRef.current && !incomingCallRef.current && !waitingCallRef.current);
                        if (canWait) {
                            const waitingPayload = {
                                callId: callId || `call-${Date.now()}`,
                                callerId: senderId,
                                callerName: senderName || 'Caller',
                                channelName: `user:${userId}`,
                                callType,
                                receivedAt: Date.now(),
                            };
                            waitingCallRef.current = waitingPayload;
                            dispatch(setWaitingCall(waitingPayload));
                            sendToUser(senderId, 'direct_signal', {
                                callId,
                                senderId: userId,
                                senderName: userName,
                                signalType: 'call-waiting',
                            });
                            dispatch(showToast({ message: `Call waiting: ${waitingPayload.callerName}`, type: 'info' }));
                        } else {
                            sendToUser(senderId, 'direct_signal', {
                                callId,
                                senderId: userId,
                                senderName: userName,
                                signalType: 'call-busy',
                            });
                        }
                        return;
                    }

                    const currentFriends = await getFriendsLocal();
                    if (!currentFriends.some((f) => f.id === senderId)) {
                        const newContact: Friend = {
                            id: senderId,
                            name: senderName || 'Caller',
                            addedAt: Date.now(),
                        };
                        await saveFriendLocal(newContact);
                        const updated = await getFriendsLocal();
                        dispatch(setFriendsList(updated));
                    }

                    const incomingCallPayload = {
                        callId: callId || `call-${Date.now()}`,
                        callerId: senderId,
                        callerName: senderName || 'Friend',
                        channelName: `user:${userId}`,
                        callType,
                        receivedAt: Date.now(),
                    };

                    incomingCallRef.current = incomingCallPayload;
                    dispatch(setIncomingCall(incomingCallPayload));

                    // Start continuous ringtone
                    soundService.startIncomingCallRingtone(callType);

                    // Callee-side 45-second auto-expiration (VIBE-BUG-004)
                    if (incomingRingingTimeoutRef.current) clearTimeout(incomingRingingTimeoutRef.current);
                    incomingRingingTimeoutRef.current = setTimeout(() => {
                        const expiredCall = incomingCallRef.current;
                        if (expiredCall?.callId === incomingCallPayload.callId) {
                            logIncomingCall(expiredCall, 'missed');
                            soundService.stopIncomingCallRingtone();
                            incomingCallRef.current = null;
                            dispatch(setIncomingCall(null));
                            dispatch(showToast({ message: `Missed call from ${senderName || 'Friend'}`, type: 'info' }));
                        }
                        // Always release the timer handle, even if this timeout belongs to a stale call.
                        incomingRingingTimeoutRef.current = null;
                    }, 45000);
                    return;
                }

                const activeId = activeCallRef.current?.callId;
                const incomingId = incomingCallRef.current?.callId;

                if (signalType === 'call-cancelled') {
                    if (waitingCallRef.current?.callId === callId) {
                        waitingCallRef.current = null;
                        dispatch(setWaitingCall(null));
                        dispatch(showToast({ message: (senderName || 'Caller') + ' cancelled the waiting call', type: 'info' }));
                        return;
                    }
                    // Ignore delayed cancellation signals for calls that are no longer ringing.
                    if (incomingId !== callId) return;
                    soundService.stopIncomingCallRingtone();
                    if (incomingRingingTimeoutRef.current) {
                        clearTimeout(incomingRingingTimeoutRef.current);
                        incomingRingingTimeoutRef.current = null;
                    }
                    const cancelledIncoming = incomingCallRef.current;
                    if (cancelledIncoming) logIncomingCall(cancelledIncoming, 'cancelled');
                    incomingCallRef.current = null;
                    dispatch(setIncomingCall(null));
                    dispatch(showToast({ message: (senderName || 'Caller') + ' cancelled the call' }));
                    return;
                }

                if (signalType === 'call-waiting') {
                    if (activeId === callId) {
                        dispatch(showToast({ message: (senderName || 'Contact') + ' will be waiting while you finish another call.', type: 'info' }));
                    }
                    return;
                }

                if (signalType === 'call-busy') {
                    if (activeId === callId) {
                        dispatch(showToast({ message: (senderName || 'Contact') + ' is busy on another call', type: 'info' }));
                        cleanupCallResources(callId, 'busy');
                    }
                    return;
                }

                if (signalType === 'call-declined') {
                    if (activeId === callId) {
                        soundService.stopIncomingCallRingtone();
                        dispatch(showToast({ message: (senderName || 'Contact') + ' declined the call' }));
                        cleanupCallResources(callId, 'declined');
                    }
                    return;
                }

                if (signalType === 'call-ended') {
                    if (activeId === callId || incomingId === callId) {
                        soundService.stopIncomingCallRingtone();
                        dispatch(showToast({ message: 'Call ended' }));
                        cleanupCallResources(callId);
                    }
                    return;
                }

                // Handle call acceptance
                if (signalType === 'call-accepted') {
                    if (activeId !== callId) return;

                    clearTimers();
                    dispatch(updateCallStatus({ status: 'connecting', callId }));

                    // Trigger offer generation via getOrCreatePeerConnection onnegotiationneeded
                    getOrCreatePeerConnection(senderId, callId);
                    return;
                }

                // Handle WebRTC Offer with Perfect Negotiation glare resolution and atomic queuing
                if (signalType === 'offer') {
                    if (activeId !== callId) return;

                    clearTimers();

                    const executeOffer = async () => {
                        if (activeCallRef.current?.callId !== callId) return;
                        const pc = getOrCreatePeerConnection(senderId, callId);
                        if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== callId) return;

                        const readyForOffer = !makingOfferRef.current &&
                            (pc.signalingState === 'stable' || isSettingRemoteAnswerPendingRef.current);
                        const offerCollision = !readyForOffer;

                        ignoreOfferRef.current = !isPolitePeerRef.current && offerCollision;
                        if (ignoreOfferRef.current) {
                            console.info('[WebRTC Perfect Negotiation] Glare detected: impolite peer ignoring incoming offer');
                            return;
                        }

                        // Polite peer executes rollback on offer collision if local offer is uncommitted
                        if (offerCollision && pc.signalingState !== 'stable') {
                            try {
                                await pc.setLocalDescription({ type: 'rollback' });
                            } catch (rollbackErr) {
                                console.warn('[WebRTC Perfect Negotiation] Polite peer rollback warning:', rollbackErr);
                            }
                        }

                        try {
                            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
                            if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== callId) return;
                            const answer = await pc.createAnswer();
                            if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== callId) return;
                            await pc.setLocalDescription(answer);
                            if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== callId) return;

                            await sendToUser(senderId, 'direct_signal', {
                                callId,
                                senderId: userId,
                                senderName: userName,
                                signalType: 'answer',
                                sdp: answer,
                            });
                            if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== callId) return;

                            // Flush buffered early ICE candidates for this still-active call.
                            while (pendingIceCandidatesRef.current.length > 0 &&
                                peerConnectionRef.current === pc && activeCallRef.current?.callId === callId) {
                                const cand = pendingIceCandidatesRef.current.shift();
                                if (cand) {
                                    await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                                }
                            }
                        } catch (err) {
                            console.warn('Error handling offer in Perfect Negotiation:', err);
                        }
                    };

                    if (isProcessingOfferRef.current && processingOfferCallIdRef.current === callId) {
                        pendingOffersQueueRef.current.push(executeOffer);
                        return;
                    }
                    if (isProcessingOfferRef.current) return;

                    isProcessingOfferRef.current = true;
                    processingOfferCallIdRef.current = callId;
                    try {
                        await executeOffer();
                        while (pendingOffersQueueRef.current.length > 0 && activeCallRef.current?.callId === callId) {
                            const nextOffer = pendingOffersQueueRef.current.shift();
                            if (nextOffer) await nextOffer();
                        }
                    } finally {
                        if (processingOfferCallIdRef.current === callId) {
                            isProcessingOfferRef.current = false;
                            processingOfferCallIdRef.current = null;
                        }
                    }
                    return;
                }

                // Handle WebRTC Answer
                if (signalType === 'answer') {
                    if (activeId !== callId) return;

                    const pc = peerConnectionRef.current;
                    if (pc && pc.signalingState === 'have-local-offer') {
                        try {
                            isSettingRemoteAnswerPendingRef.current = true;
                            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
                            if (peerConnectionRef.current !== pc || activeCallRef.current?.callId !== callId) return;

                            // Flush buffered early ICE candidates
                            while (pendingIceCandidatesRef.current.length > 0 &&
                                peerConnectionRef.current === pc && activeCallRef.current?.callId === callId) {
                                const cand = pendingIceCandidatesRef.current.shift();
                                if (cand) {
                                    await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                                }
                            }
                        } catch (err) {
                            console.warn('Error setting remote answer:', err);
                        } finally {
                            if (peerConnectionRef.current === pc) {
                                isSettingRemoteAnswerPendingRef.current = false;
                            }
                        }
                    }
                    return;
                }

                // Handle remote camera toggle notification & voice-to-video upgrade/downgrade
                if (signalType === 'camera-toggle') {
                    if (activeId === callId) {
                        const isVideoOn = Boolean(payload.isVideoEnabled);
                        dispatch(setRemoteVideoEnabled(isVideoOn));

                        const currentCall = activeCallRef.current;
                        if (isVideoOn) {
                            // If remote peer upgraded their camera, promote callType to video
                            dispatch(setCallType('video'));
                        } else {
                            // If remote peer disabled camera, and local camera is also not active, revert callType to audio
                            if (!currentCall?.isVideoEnabled) {
                                dispatch(setCallType('audio'));
                            }
                        }
                    }
                    return;
                }

                // Handle ICE Candidate with early candidate buffering
                if (signalType === 'ice-candidate') {
                    if (activeId !== callId) return;

                    const pc = peerConnectionRef.current;
                    if (pc && pc.remoteDescription && pc.remoteDescription.type) {
                        try {
                            await pc.addIceCandidate(new RTCIceCandidate(candidate));
                        } catch (e) {
                            if (!ignoreOfferRef.current) {
                                console.warn('Error adding ICE candidate:', e);
                            }
                        }
                    } else if (candidate) {
                        // Buffer candidate until remoteDescription is set
                        pendingIceCandidatesRef.current.push(candidate);
                    }
                    return;
                }
            })
            .subscribe();

        personalChannelRef.current = channel;

        return () => {
            channel.unsubscribe();
        };
    }, [userId, userName, dispatch, getOrCreatePeerConnection, sendToUser, cleanupCallResources, clearTimers, logIncomingCall]);

    // Calls promoted from the waiting queue use the same ringing timeout and missed-call history path.
    useEffect(() => {
        if (!incomingCall || incomingRingingTimeoutRef.current) return;
        soundService.startIncomingCallRingtone(incomingCall.callType);
        incomingRingingTimeoutRef.current = setTimeout(() => {
            const expiredCall = incomingCallRef.current;
            if (expiredCall?.callId === incomingCall.callId) {
                logIncomingCall(expiredCall, 'missed');
                soundService.stopIncomingCallRingtone();
                incomingCallRef.current = null;
                dispatch(setIncomingCall(null));
                dispatch(showToast({ message: `Missed call from ${expiredCall.callerName}`, type: 'info' }));
            }
            incomingRingingTimeoutRef.current = null;
        }, 45000);
    }, [incomingCall?.callId, dispatch, logIncomingCall]);

    // Send 1-on-1 direct messages. First contact exchanges public keys only;
    // message content stays queued locally until encryption is possible.
    const sendDirectMessage = useCallback(async (friendId: string, text: string) => {
        const cleanText = text.trim();
        if (!cleanText) return;

        // Resolve the self-certifying guest ID before constructing any signed
        // key-exchange payload. The initial render may still hold a temporary ID.
        const senderId = user?.id || (await guestSessionService.getOrCreateGuestIdentityKey()).guestId;
        const senderName = user?.user_metadata?.full_name || (user?.id ? 'Vibe User' : `Guest ${senderId.slice(-4)}`);
        if (!user?.id && senderId !== guestId) setGuestId(senderId);

        const nextSeq = await getNextMessageSequenceLocal(friendId, senderId);
        const messageId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const msg: DirectMessage = {
            id: messageId,
            friendId,
            senderId,
            senderName,
            text: cleanText,
            timestamp: Date.now(),
            seq: nextSeq,
            status: 'sending',
        };

        await saveDirectMessageLocal(msg, true);
        dispatch(addDirectMessage(msg));

        try {
            const identity = await e2eeService.getOrCreateLocalIdentity();
            const peerKey = await e2eeService.getPeerPublicKey(friendId);
            if (peerKey && await sendEncryptedDirectMessage(friendId, msg)) {
                window.dispatchEvent(new Event('vibeon:outbox-changed'));
                return;
            }

            const peerRecord = await e2eeService.getStoredPeerKeyRecord(friendId);
            if (peerKey && peerRecord?.verificationStatus !== 'verified') {
                // Do not initiate redundant key exchange or schedule transport retries
                // when the only blocker is explicit fingerprint confirmation.
                await blockPendingMessageDeliveryLocal(
                    msg.id,
                    'Verify this contact identity fingerprint before sending encrypted messages'
                );
                dispatch(showToast({
                    message: 'Message safely queued. Verify this contact’s identity fingerprint to send it.',
                    type: 'info',
                }));
                window.dispatchEvent(new Event('vibeon:outbox-changed'));
                return;
            }

            const pending = pendingEncryptedMessagesRef.current.get(friendId) || [];
            if (!pending.some((queuedMessage) => queuedMessage.id === msg.id)) pending.push(msg);
            pendingEncryptedMessagesRef.current.set(friendId, pending);

            // Send our public key and request the peer's key. This event contains no
            // message body; the peer replies with its public key before queued content
            // is encrypted and transmitted. Also use this as a retry trigger when the
            // peer was known but its realtime channel was temporarily unavailable.
            const outstanding = pendingKeyExchangeRequestsRef.current.get(friendId) || new Set<string>();
            outstanding.add(messageId);
            pendingKeyExchangeRequestsRef.current.set(friendId, outstanding);
            const requestSent = await sendToUser(friendId, 'direct_key_exchange', {
                type: 'request',
                senderId,
                senderName,
                publicKeyJwk: identity.publicKeyJwk,
                requestId: messageId,
            });
            await recordPendingMessageAttemptLocal(
                messageId,
                requestSent ? undefined : 'Encryption key exchange could not be delivered'
            );
            window.dispatchEvent(new Event('vibeon:outbox-changed'));
            if (!requestSent) {
                outstanding.delete(messageId);
                if (outstanding.size === 0) pendingKeyExchangeRequestsRef.current.delete(friendId);
                dispatch(showToast({
                    message: 'Message is queued securely. Could not reach the contact to exchange encryption keys yet.',
                    type: 'info',
                }));
            }
        } catch (error) {
            console.error('[DirectComms] Could not prepare encrypted message:', error);
            dispatch(showToast({ message: 'Message could not be secured. Please try again.', type: 'error' }));
        }
    }, [user?.id, user?.user_metadata?.full_name, guestId, dispatch, sendToUser, sendEncryptedDirectMessage]);

    // Restore durable outgoing messages after refresh, app restart or network recovery.
    const isResumingOutboxRef = useRef(false);
    const outboxRetryTimerRef = useRef<NodeJS.Timeout | null>(null);
    const resumePendingMessageDeliveries = useCallback(async () => {
        if (isResumingOutboxRef.current) return;
        isResumingOutboxRef.current = true;
        if (outboxRetryTimerRef.current) {
            clearTimeout(outboxRetryTimerRef.current);
            outboxRetryTimerRef.current = null;
        }
        try {
            const pending = await getPendingMessageDeliveriesLocal(userId);
            const grouped = new Map<string, typeof pending>();
            for (const item of pending) {
                const group = grouped.get(item.friendId) || [];
                group.push(item);
                grouped.set(item.friendId, group);
            }

            for (const [friendId, records] of grouped) {
                if (userIdRef.current !== userId) return;
                const storedMessages = await getDirectMessagesLocal(friendId);
                const activeRecords = records.filter((record) => !record.blocked);
                if (activeRecords.length === 0) continue;
                const recordIds = new Set(activeRecords.map((record) => record.messageId));
                const queuedMessages = storedMessages.filter((message) => recordIds.has(message.id));
                if (queuedMessages.length === 0) continue;

                pendingEncryptedMessagesRef.current.set(friendId, queuedMessages);
                const peerKey = await e2eeService.getPeerPublicKey(friendId);
                if (peerKey) {
                    for (const message of queuedMessages) {
                        if (userIdRef.current !== userId) return;
                        const record = activeRecords.find((item) => item.messageId === message.id);
                        if (record && record.nextAttemptAt > Date.now()) continue;
                        await sendEncryptedDirectMessage(friendId, message);
                    }
                    continue;
                }

                if (activeRecords.every((record) => record.nextAttemptAt > Date.now())) continue;
                const identity = await e2eeService.getOrCreateLocalIdentity();
                if (userIdRef.current !== userId) return;
                const requestId = queuedMessages[0].id;
                const outstanding = pendingKeyExchangeRequestsRef.current.get(friendId) || new Set<string>();
                // Reuse the request ID so a delayed response to an earlier retry
                // remains valid; the signed envelope nonce still changes per send.
                outstanding.add(requestId);
                pendingKeyExchangeRequestsRef.current.set(friendId, outstanding);

                const sent = await sendToUser(friendId, 'direct_key_exchange', {
                    type: 'request',
                    senderId: userId,
                    senderName: userName,
                    publicKeyJwk: identity.publicKeyJwk,
                    requestId,
                });
                for (const message of queuedMessages) {
                    await recordPendingMessageAttemptLocal(
                        message.id,
                        sent ? undefined : 'Could not resume encryption key exchange'
                    );
                }
                if (!sent) {
                    outstanding.delete(requestId);
                    if (outstanding.size === 0) pendingKeyExchangeRequestsRef.current.delete(friendId);
                }
            }
        } catch (error) {
            console.warn('[DirectComms] Failed to restore pending outgoing messages:', error);
        } finally {
            isResumingOutboxRef.current = false;
            if (userIdRef.current !== userId) {
                window.dispatchEvent(new Event('vibeon:outbox-changed'));
            } else {
                try {
                    const remaining = (await getPendingMessageDeliveriesLocal(userId)).filter((item) => !item.blocked);
                    if (remaining.length > 0) {
                        const nextAttemptAt = Math.min(...remaining.map((item) => item.nextAttemptAt));
                        const delay = Math.max(1_000, nextAttemptAt - Date.now());
                        outboxRetryTimerRef.current = setTimeout(() => {
                            void resumePendingMessageDeliveries();
                        }, delay);
                    }
                } catch (scheduleError) {
                    console.warn('[DirectComms] Could not schedule pending-message retry:', scheduleError);
                }
            }
        }
    }, [sendEncryptedDirectMessage, sendToUser, userId, userName]);

    useEffect(() => {
        void resumePendingMessageDeliveries();
        const retryWhenAvailable = () => { void resumePendingMessageDeliveries(); };
        const retryWhenVisible = () => {
            if (document.visibilityState === 'visible') retryWhenAvailable();
        };
        const retryFromOutboxChange = () => { void resumePendingMessageDeliveries(); };
        window.addEventListener('online', retryWhenAvailable);
        window.addEventListener('vibeon:outbox-changed', retryFromOutboxChange);
        document.addEventListener('visibilitychange', retryWhenVisible);
        return () => {
            window.removeEventListener('online', retryWhenAvailable);
            window.removeEventListener('vibeon:outbox-changed', retryFromOutboxChange);
            document.removeEventListener('visibilitychange', retryWhenVisible);
            if (outboxRetryTimerRef.current) clearTimeout(outboxRetryTimerRef.current);
        };
    }, [resumePendingMessageDeliveries]);

    // Acquire media stream with camera fallback
    const acquireMediaStream = async (requestedCallType: CallType): Promise<{ stream: MediaStream; hasVideo: boolean }> => {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error('MEDIA_DEVICES_UNAVAILABLE');
        }
        if (requestedCallType === 'video') {
            let audioStream: MediaStream;
            try {
                audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            } catch (error) {
                dispatch(showToast({ message: getMediaAccessErrorMessage(error, 'microphone'), type: 'error' }));
                throw error;
            }
            try {
                const videoStream = await navigator.mediaDevices.getUserMedia({
                    audio: false,
                    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
                });
                const videoTrack = videoStream.getVideoTracks()[0];
                if (videoTrack) audioStream.addTrack(videoTrack);
                return { stream: audioStream, hasVideo: Boolean(videoTrack) };
            } catch (error) {
                dispatch(showToast({ message: `${getMediaAccessErrorMessage(error, 'camera')} Continuing with voice only.`, type: 'info' }));
                return { stream: audioStream, hasVideo: false };
            }
        }
        try {
            return { stream: await navigator.mediaDevices.getUserMedia({ audio: true, video: false }), hasVideo: false };
        } catch (error) {
            dispatch(showToast({ message: getMediaAccessErrorMessage(error, 'microphone'), type: 'error' }));
            throw error;
        }
    };

    // Receiver presence availability check reusing aggregateUserPresenceSessions
    // Inherits strict 15s future-drift tolerance, 90s stale threshold, and online=false filtering
    const checkRecipientOnline = useCallback((targetUserId: string): boolean => {
        const now = Date.now();

        // 1. Inspect presence state in active joined social:presence channel
        try {
            const channels = supabase.getChannels();
            const globalChannel = channels.find(
                (c) =>
                    (c.topic === 'realtime:social:presence' || c.topic === 'social:presence') &&
                    c.state === 'joined'
            );
            if (globalChannel) {
                const presenceState = globalChannel.presenceState();
                const sessions = presenceState[targetUserId] as any[];
                if (Array.isArray(sessions) && sessions.length > 0) {
                    const aggregated = aggregateUserPresenceSessions(sessions, now);
                    if (aggregated.online) return true;
                }
            }
        } catch (err) {
            console.warn('[DirectComms] Could not inspect channel presence state:', err);
        }

        // 2. Fallback to local Redux onlinePresenceMap (evaluated with same validation rules)
        const mapEntry = onlinePresenceMapRef.current[targetUserId];
        if (mapEntry) {
            const aggregated = aggregateUserPresenceSessions([mapEntry], now);
            if (aggregated.online) return true;
        }

        return false;
    }, []);

    // Start 1-click call to a friend (supports audio and video)
    // Signaling-First implementation: Presence is informational, NOT an unconditional gate.
    const callFriend = useCallback(async (friend: Friend, requestedCallType: CallType = 'audio') => {
        if (isCallActiveRef.current || incomingCallRef.current) {
            dispatch(showToast({ message: 'Finish or decline the current call before starting another.', type: 'info' }));
            return;
        }
        // Presence is evaluated for informational awareness only (e.g. logging)
        const isOnline = checkRecipientOnline(friend.id);
        if (!isOnline) {
            console.info(`[DirectCommunication] Recipient ${friend.name} presence is not currently visible; proceeding with signaling-first invitation.`);
        }

        try {
            const { stream, hasVideo } = await acquireMediaStream(requestedCallType);
            localStreamRef.current = stream;
            setLocalStream(stream);

            const newCallId = generateCallId();

            dispatch(startDirectCall({
                callId: newCallId,
                friendId: friend.id,
                friendName: friend.name,
                callType: requestedCallType,
                isIncoming: false,
            }));

            if (requestedCallType === 'video' && !hasVideo) {
                dispatch(setCallVideoEnabled(false));
            }

            // Start playing standard telephone-style rhythmic ringback tone for caller
            soundService.startOutgoingCallRingback();

            // Attempt authorized signaling over Realtime channel
            sendToUser(friend.id, 'direct_signal', {
                callId: newCallId,
                senderId: userId,
                senderName: userName,
                signalType: 'call-request',
                callType: requestedCallType,
                sentAt: Date.now(),
            });

            clearTimers();
            ringingTimeoutRef.current = setTimeout(() => {
                if (activeCallRef.current?.status === 'ringing' && activeCallRef.current.callId === newCallId) {
                    dispatch(showToast({ message: `${friend.name || 'User'} is unavailable`, type: 'info' }));
                    sendToUser(friend.id, 'direct_signal', {
                        callId: newCallId,
                        senderId: userId,
                        senderName: userName,
                        signalType: 'call-cancelled',
                    });
                    cleanupCallResources(newCallId, 'missed');
                }
            }, 45000);
        } catch (err) {
            console.error('Failed to get media stream:', err);
            if (err instanceof Error && err.message === 'MEDIA_DEVICES_UNAVAILABLE') {
                dispatch(showToast({ message: 'This browser or device does not support microphone access.', type: 'error' }));
            }
        }
    }, [checkRecipientOnline, userId, userName, dispatch, sendToUser, clearTimers, cleanupCallResources]);

    // Accept incoming call (supports audio and video)
    const acceptIncomingCall = useCallback(async (callerId: string, callerName: string) => {
        soundService.stopIncomingCallRingtone();
        if (incomingRingingTimeoutRef.current) {
            clearTimeout(incomingRingingTimeoutRef.current);
            incomingRingingTimeoutRef.current = null;
        }

        const incoming = incomingCallRef.current;
        if (isCallActiveRef.current) {
            dispatch(showToast({ message: 'End the active call before answering the waiting call.', type: 'info' }));
            return;
        }
        const currentCallId = incoming?.callId || generateCallId();
        const incomingCallType = incoming?.callType || 'audio';

        try {
            const { stream, hasVideo } = await acquireMediaStream(incomingCallType);
            localStreamRef.current = stream;
            setLocalStream(stream);

            const friendObj: Friend = {
                id: callerId,
                name: callerName,
                addedAt: Date.now(),
            };

            await saveFriendLocal(friendObj);

            incomingCallRef.current = null;
            dispatch(startDirectCall({
                callId: currentCallId,
                friendId: callerId,
                friendName: callerName,
                callType: incomingCallType,
                isIncoming: true,
            }));

            if (incomingCallType === 'video' && !hasVideo) {
                dispatch(setCallVideoEnabled(false));
            }

            // Pre-initialize RTCPeerConnection and attach local media tracks immediately upon accepting
            getOrCreatePeerConnection(callerId, currentCallId);

            sendToUser(callerId, 'direct_signal', {
                callId: currentCallId,
                senderId: userId,
                senderName: userName,
                signalType: 'call-accepted',
            });
        } catch (err) {
            console.error('Failed to accept call media stream:', err);
            dispatch(showToast({ message: 'Could not access audio hardware', type: 'error' }));
            incomingCallRef.current = null;
            dispatch(setIncomingCall(null));
            promoteQueuedCall();
            sendToUser(callerId, 'direct_signal', {
                callId: currentCallId,
                senderId: userId,
                senderName: userName,
                signalType: 'call-declined',
            });
        }
    }, [userId, userName, dispatch, sendToUser, promoteQueuedCall]);

    // Decline incoming call
    const declineIncomingCall = useCallback((callerId: string) => {
        soundService.stopIncomingCallRingtone();
        if (incomingRingingTimeoutRef.current) {
            clearTimeout(incomingRingingTimeoutRef.current);
            incomingRingingTimeoutRef.current = null;
        }

        const incoming = incomingCallRef.current;
        const currentCallId = incoming?.callId;
        if (incoming) logIncomingCall(incoming, 'declined');

        incomingCallRef.current = null;
        dispatch(setIncomingCall(null));
        promoteQueuedCall();
        sendToUser(callerId, 'direct_signal', {
            callId: currentCallId,
            senderId: userId,
            senderName: userName,
            signalType: 'call-declined',
        });
    }, [userId, userName, dispatch, sendToUser, logIncomingCall, promoteQueuedCall]);

    const declineWaitingCall = useCallback(() => {
        const waiting = waitingCallRef.current;
        if (!waiting) return;

        waitingCallRef.current = null;
        dispatch(setWaitingCall(null));
        logIncomingCall(waiting, 'declined');
        void sendToUser(waiting.callerId, 'direct_signal', {
            callId: waiting.callId,
            senderId: userId,
            senderName: userName,
            signalType: 'call-declined',
        });
    }, [dispatch, logIncomingCall, sendToUser, userId, userName]);

    // End / Cancel current call
    const endCall = useCallback(() => {
        const active = activeCallRef.current;
        const targetFriendId = active?.friendId || activeCallFriend?.id;
        const targetCallId = active?.callId;

        if (targetFriendId) {
            const signalType = active?.status === 'ringing' ? 'call-cancelled' : 'call-ended';
            sendToUser(targetFriendId, 'direct_signal', {
                callId: targetCallId,
                senderId: userId,
                senderName: userName,
                signalType,
            });
        }

        cleanupCallResources(targetCallId);
    }, [activeCallFriend, userId, userName, sendToUser, cleanupCallResources]);

    // Toggle Microphone Mute
    const toggleMute = useCallback(() => {
        if (localStreamRef.current) {
            const audioTracks = localStreamRef.current.getAudioTracks();
            const willBeMuted = !isMuted;
            audioTracks.forEach((track) => {
                track.enabled = !willBeMuted;
            });
            dispatch(setCallMuted(willBeMuted));
        }
    }, [isMuted, dispatch]);

    // Keep the native foreground service alive for the lifetime of the active call.
    useEffect(() => {
        if (!isCallActive || !activeCall) {
            nativeCallNotificationService.stopForegroundCall();
            return;
        }
        nativeCallNotificationService.startForegroundCall({
            friendName: activeCall.friendName,
            callType: activeCall.isVideoEnabled && Boolean(localStreamRef.current?.getVideoTracks().some((track) => track.readyState === 'live')) ? 'video' : 'audio',
        }).then((started) => {
            if (!started && activeCallRef.current?.callId === activeCall.callId && foregroundWarningCallRef.current !== activeCall.callId) {
                foregroundWarningCallRef.current = activeCall.callId;
                dispatch(showToast({
                    message: 'Android could not enable background call protection. Keep Vibe On open during this call.',
                    type: 'info',
                }));
            }
        });
    }, [isCallActive, activeCall?.callId, activeCall?.friendName, activeCall?.isVideoEnabled, dispatch]);

    // Audio focus and route listeners are registered once per call, not on mute/status renders.
    useEffect(() => {
        if (!isCallActive || !activeCall) {
            // Do not abandon global audio focus on initial mount: music playback owns media focus.
            if (callAudioFocusHeldRef.current) {
                callAudioFocusHeldRef.current = false;
                void nativeCallNotificationService.abandonAudioFocus();
            }
            void nativeCallNotificationService.removeAudioLifecycleListeners();
            persistentAudioManager.setVolume(1);
            return;
        }

        let disposed = false;
        nativeCallNotificationService.requestAudioFocus().then((granted) => {
            if (disposed) {
                // A call can end while the native focus request is still pending.
                if (granted && !isCallActiveRef.current) {
                    void nativeCallNotificationService.abandonAudioFocus();
                }
                return;
            }
            callAudioFocusHeldRef.current = granted;
        });

        void nativeCallNotificationService.setupAudioLifecycleListeners({
            onFocusLost: () => persistentAudioManager.setVolume(0.35),
            onFocusGained: () => persistentAudioManager.setVolume(1),
            onBecomingNoisy: () => {
                nativeCallNotificationService.setSpeakerphoneOn(false);
                persistentAudioManager.setSinkId('default');
                dispatch(setCallSpeakerOn(false));
            },
        });

        return () => {
            disposed = true;
            void nativeCallNotificationService.removeAudioLifecycleListeners();
        };
    }, [isCallActive, activeCall?.callId, dispatch]);

    // Keep the notification content current without re-requesting audio focus.
    useEffect(() => {
        if (!isCallActive || !activeCall) return;

        const formatDuration = (connectedAt: number | null) => {
            if (!connectedAt) return activeCall.status;
            const totalSecs = Math.max(0, Math.floor((Date.now() - connectedAt) / 1000));
            const mins = Math.floor(totalSecs / 60);
            const secs = totalSecs % 60;
            return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        };

        const updateNotification = () => {
            nativeCallNotificationService.showCallNotification({
                friendName: activeCall.friendName,
                callType: activeCall.callType,
                isMuted: Boolean(activeCall.isMuted),
                duration: formatDuration(activeCall.connectedAt),
            });
        };

        updateNotification();
        const interval = setInterval(updateNotification, 1000);
        return () => clearInterval(interval);
    }, [
        isCallActive,
        activeCall?.callId,
        activeCall?.friendName,
        activeCall?.callType,
        activeCall?.isMuted,
        activeCall?.connectedAt,
        activeCall?.status,
    ]);

    // Notification actions are bound to the current call and cleaned up when it ends.
    useEffect(() => {
        if (!isCallActive || !activeCall) {
            nativeCallNotificationService.removeActionListener();
            return;
        }
        nativeCallNotificationService.setupActionListener((action) => {
            if (action === 'toggleMute') toggleMute();
            if (action === 'endCall') endCall();
        });
        return () => {
            nativeCallNotificationService.removeActionListener();
        };
    }, [isCallActive, activeCall?.callId, toggleMute, endCall]);

    // Surface incoming calls above the lock screen and route native Answer / Decline actions back into the same call flow.
    useEffect(() => {
        if (!incomingCall) {
            nativeCallNotificationService.clearIncomingCallNotification();
            return;
        }

        nativeCallNotificationService.showIncomingCallNotification({
            callerName: incomingCall.callerName,
            callType: incomingCall.callType,
        });
        nativeCallNotificationService.setupActionListener((action) => {
            if (action === 'acceptCall') {
                acceptIncomingCall(incomingCall.callerId, incomingCall.callerName);
            } else if (action === 'declineCall') {
                declineIncomingCall(incomingCall.callerId);
            }
        });

        return () => {
            nativeCallNotificationService.clearIncomingCallNotification();
            nativeCallNotificationService.removeActionListener();
        };
    }, [incomingCall?.callId, acceptIncomingCall, declineIncomingCall]);

    // Toggle Video Camera with reusable RTCRtpSender
    const toggleVideo = useCallback(async () => {
        const active = activeCallRef.current;
        if (!active || !peerConnectionRef.current) return;

        const currentVideoEnabled = active.isVideoEnabled;
        const nextVideoState = !currentVideoEnabled;

        const pc = peerConnectionRef.current;
        const senders = pc.getSenders();
        let videoSender = senders.find((s) => s.track && s.track.kind === 'video');

        if (!videoSender) {
            videoSender = senders.find((s) => s.track === null && (s as any).kind === 'video');
        }

        if (nextVideoState) {
            try {
                let videoTrack = localStreamRef.current?.getVideoTracks()[0];

                if (!videoTrack || videoTrack.readyState === 'ended') {
                    const newStream = await navigator.mediaDevices.getUserMedia({
                        video: { facingMode: active.facingMode || 'user' },
                        audio: false,
                    });
                    videoTrack = newStream.getVideoTracks()[0];
                    if (localStreamRef.current) {
                        localStreamRef.current.addTrack(videoTrack);
                    }
                }

                videoTrack.enabled = true;

                if (videoSender) {
                    await videoSender.replaceTrack(videoTrack);
                } else {
                    pc.addTrack(videoTrack, localStreamRef.current!);
                }

                dispatch(setCallVideoEnabled(true));
                dispatch(setCallType('video'));
                setLocalStream(new MediaStream(localStreamRef.current?.getTracks() || []));

                sendToUser(active.friendId, 'direct_signal', {
                    callId: active.callId,
                    senderId: userId,
                    senderName: userName,
                    signalType: 'camera-toggle',
                    isVideoEnabled: true,
                });
            } catch (err) {
                console.warn('Failed to enable camera track:', err);
                dispatch(showToast({ message: getMediaAccessErrorMessage(err, 'camera'), type: 'error' }));
            }
        } else {
            // VIBE-BUG-006: Explicitly stop camera hardware sensor and release sender track
            const videoTracks = localStreamRef.current?.getVideoTracks() || [];
            videoTracks.forEach((t) => {
                try {
                    t.stop();
                    localStreamRef.current?.removeTrack(t);
                } catch (e) {
                    console.warn('Error stopping video track:', e);
                }
            });

            if (videoSender) {
                try {
                    await videoSender.replaceTrack(null);
                } catch (e) {
                    console.warn('Error replacing sender track with null:', e);
                }
            }

            dispatch(setCallVideoEnabled(false));
            // If remote video is also not active, downgrade callType to audio
            if (!active.isRemoteVideoEnabled) {
                dispatch(setCallType('audio'));
            }
            setLocalStream(new MediaStream(localStreamRef.current?.getTracks() || []));

            sendToUser(active.friendId, 'direct_signal', {
                callId: active.callId,
                senderId: userId,
                senderName: userName,
                signalType: 'camera-toggle',
                isVideoEnabled: false,
            });
        }
    }, [userId, userName, dispatch, sendToUser]);

    // Flip Front / Rear Camera with replaceTrack
    const flipCamera = useCallback(async () => {
        const active = activeCallRef.current;
        if (!active || !peerConnectionRef.current || !active.isVideoEnabled) return;

        const currentFacing = active.facingMode || 'user';
        const nextFacing = currentFacing === 'user' ? 'environment' : 'user';

        try {
            const newStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { exact: nextFacing } },
                audio: false,
            });
            const newVideoTrack = newStream.getVideoTracks()[0];

            const pc = peerConnectionRef.current;
            const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');

            if (videoSender) {
                const oldTrack = videoSender.track;
                await videoSender.replaceTrack(newVideoTrack);
                if (oldTrack) {
                    oldTrack.stop();
                    if (localStreamRef.current) {
                        localStreamRef.current.removeTrack(oldTrack);
                    }
                }
            }

            if (localStreamRef.current) {
                localStreamRef.current.addTrack(newVideoTrack);
            }

            setLocalStream(new MediaStream(localStreamRef.current?.getTracks() || []));
            dispatch(setCallFacingMode(nextFacing));
        } catch (err) {
            console.warn('Exact camera flip failed, trying non-exact constraint:', err);
            try {
                const fallbackStream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: nextFacing },
                    audio: false,
                });
                const fallbackTrack = fallbackStream.getVideoTracks()[0];
                const pc = peerConnectionRef.current;
                const videoSender = pc?.getSenders().find((s) => s.track && s.track.kind === 'video');
                if (videoSender) {
                    const oldTrack = videoSender.track;
                    await videoSender.replaceTrack(fallbackTrack);
                    if (oldTrack) {
                        oldTrack.stop();
                        if (localStreamRef.current) {
                            localStreamRef.current.removeTrack(oldTrack);
                        }
                    }
                }
                if (localStreamRef.current) {
                    localStreamRef.current.addTrack(fallbackTrack);
                }
                setLocalStream(new MediaStream(localStreamRef.current?.getTracks() || []));
                dispatch(setCallFacingMode(nextFacing));
            } catch (e2) {
                console.warn('Fallback camera flip failed:', e2);
                dispatch(showToast({ message: getMediaAccessErrorMessage(e2, 'camera'), type: 'info' }));
            }
        }
    }, [dispatch]);

    // Toggle Speaker Output
    const toggleSpeaker = useCallback(async () => {
        const isSpeakerOn = activeCallRef.current?.isSpeakerOn ?? false;
        const nextState = !isSpeakerOn;

        const nativeHandled = await nativeCallNotificationService.setSpeakerphoneOn(nextState);
        if (!nativeHandled) {
            try {
                if (typeof navigator !== 'undefined' && 'mediaDevices' in navigator && 'enumerateDevices' in navigator.mediaDevices) {
                    const devices = await navigator.mediaDevices.enumerateDevices();
                    const outputs = devices.filter((device) => device.kind === 'audiooutput');
                    const target = nextState
                        ? outputs.find((device) => device.deviceId !== 'default')
                        : outputs.find((device) => device.deviceId === 'default');
                    if (target) {
                        const routed = await persistentAudioManager.setSinkId(target.deviceId);
                        if (!routed) dispatch(showToast({ message: 'This browser does not support audio output switching.', type: 'info' }));
                    }
                }
            } catch (error) {
                console.warn('[WebRTC] Audio output selection is unavailable:', error);
                dispatch(showToast({ message: 'Audio output switching is unavailable on this device.', type: 'info' }));
            }
        }
        dispatch(setCallSpeakerOn(nextState));
    }, [dispatch]);

    // Add friend locally
    const addNewFriend = useCallback(async (friendId: string, name: string) => {
        const friend: Friend = { id: friendId, name, addedAt: Date.now() };
        await saveFriendLocal(friend);
        const list = await getFriendsLocal();
        dispatch(setFriendsList(list));
    }, [dispatch]);

    const contextValue: DirectCommunicationContextValue = {
        sendDirectMessage,
        callFriend,
        acceptIncomingCall,
        declineIncomingCall,
        declineWaitingCall,
        endCall,
        toggleMute,
        toggleVideo,
        toggleSpeaker,
        flipCamera,
        addNewFriend,
        userId,
        localStream,
        remoteStream,
    };

    return (
        <DirectCommunicationContext.Provider value={contextValue}>
            {children}
        </DirectCommunicationContext.Provider>
    );
};

export const useDirectCommunication = (): DirectCommunicationContextValue => {
    const context = useContext(DirectCommunicationContext);
    if (!context) {
        throw new Error('useDirectCommunication must be used within a DirectCommunicationProvider');
    }
    return context;
};

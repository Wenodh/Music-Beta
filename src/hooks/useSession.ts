import { useEffect, useRef, useCallback, useState } from 'react';
import { useAppSelector, useAppDispatch } from './redux';
import { supabase } from '../lib/supabase';
import { soundService } from '../services/soundService';
import { RealtimeChannel } from '@supabase/supabase-js';
import {
    setParticipants,
    addReaction,
    removeReaction,
    addMessage,
    leaveSession,
    setIsCallActive,
    setIsMuted,
    setConnectionStatus,
    setIsSyncing,
    setSessionError,
    addOrUpdatePublicParty,
    removePublicParty,
    setPublicParties,
    setStateVersion,
    incrementStateVersion,
    setHostGracePeriod,
    setGraceSecondsRemaining,
    setTempRateMultiplier,
    setSongUnavailable,
    setChatMutedByHost,
    promoteToHost,
    demoteFromHost,
    setHostId
} from '../features/session/sessionSlice';
import { partyService } from '../services/partyService';
import { iceServerService } from '../services/webrtc/iceServerService';
import {
    playMusic,
    pauseMusic,
    setSongs,
    setPlaybackSpeed
} from '../features/musicplayer/musicPlayerSlice';
import { musicApiService } from '../services/musicApiService';
import { mapApiSongToSong } from '../services/favoriteRecoveryService';
import { getPlaybackPositionSnapshot, subscribePlaybackPosition } from '../services/playbackPositionStore';

export const useSession = () => {
    const dispatch = useAppDispatch();
    const [roomMembershipKey, setRoomMembershipKey] = useState<string | null>(null);
    const {
        roomCode,
        partyName,
        partyDescription,
        partyCategory,
        isPublic,
        isHost,
        isJoined,
        isCallActive,
        isMuted,
        participants,
        stateVersion,
        isChatMutedByHost,
        hostGracePeriodActive
    } = useAppSelector(state => state.session);

    const { currentSong, isPlaying, currentTime: persistedCurrentTime, songs, playbackSpeed } = useAppSelector(state => state.musicPlayer);
    const { user } = useAppSelector(state => state.auth);
    const anonymousId = useRef(`anon-${Math.random().toString(36).substring(2, 9)}`).current;
    const userId = user?.id || anonymousId;

    const channelRef = useRef<RealtimeChannel | null>(null);
    const localStreamRef = useRef<MediaStream | null>(null);
    const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());

    const isInternalAction = useRef(false);

    // Dynamic state refs for listeners
    const isPlayingRef = useRef(isPlaying);
    const currentSongRef = useRef(currentSong);
    const currentTimeRef = useRef(persistedCurrentTime);
    const songsRef = useRef(songs);
    const isHostRef = useRef(isHost);
    // Only the persisted room row is authoritative for host-only actions.
    const authoritativeHostIdRef = useRef<string | null>(null);
    const previousSessionRef = useRef({
        isJoined,
        roomCode,
        userId,
        isHost,
        isPublic
    });
    const stateVersionRef = useRef(stateVersion);
    const basePlaybackSpeedRef = useRef(playbackSpeed);

    useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
    useEffect(() => { currentSongRef.current = currentSong; }, [currentSong]);
    useEffect(() => { currentTimeRef.current = persistedCurrentTime; }, [persistedCurrentTime]);
    useEffect(() => {
        if (!isJoined) return;
        const syncLivePosition = () => {
            const position = getPlaybackPositionSnapshot();
            if (position.songId === currentSong?.id) currentTimeRef.current = position.position;
        };
        syncLivePosition();
        return subscribePlaybackPosition(syncLivePosition);
    }, [currentSong?.id, isJoined]);
    useEffect(() => { songsRef.current = songs; }, [songs]);
    useEffect(() => { isHostRef.current = isHost; }, [isHost]);
    useEffect(() => { stateVersionRef.current = stateVersion; }, [stateVersion]);
    useEffect(() => { basePlaybackSpeedRef.current = playbackSpeed; }, [playbackSpeed]);

    // Timer & Grace Period Refs
    const graceTimerRef = useRef<NodeJS.Timeout | null>(null);
    const graceIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const tempRateTimeoutRef = useRef<NodeJS.Timeout | null>(null);

    // Helper to safely restore user base playback speed
    const restoreBaseSpeed = useCallback(() => {
        if (tempRateTimeoutRef.current) {
            clearTimeout(tempRateTimeoutRef.current);
            tempRateTimeoutRef.current = null;
        }
        dispatch(setTempRateMultiplier(1.0));
        window.dispatchEvent(new CustomEvent('session-rate-adjustment', {
            detail: { rateMultiplier: 1.0, effectiveSpeed: basePlaybackSpeedRef.current }
        }));
    }, [dispatch]);

    // Clear Host Grace Period (Declared early to prevent TDZ reference errors)
    const cancelHostGracePeriod = useCallback(() => {
        if (graceTimerRef.current) {
            clearTimeout(graceTimerRef.current);
            graceTimerRef.current = null;
        }
        if (graceIntervalRef.current) {
            clearInterval(graceIntervalRef.current);
            graceIntervalRef.current = null;
        }
        dispatch(setHostGracePeriod({ active: false, remaining: 30 }));
    }, [dispatch]);

    // Host broadcast of party updates to discovery lobby
    useEffect(() => {
        if (!isHost || !isJoined || !roomCode || !isPublic) return;

        const broadcastParty = () => {
            partyService.broadcastPartyUpdate({
                roomCode,
                partyName: partyName || 'Listening Party',
                description: partyDescription,
                category: partyCategory,
                hostId: userId,
                hostName: user?.user_metadata?.full_name || 'Host',
                hostAvatar: user?.user_metadata?.avatar_url,
                songTitle: currentSong?.name,
                songArtist: currentSong?.artist,
                songArtwork: currentSong?.image?.[currentSong.image.length - 1]?.link || currentSong?.image?.[0]?.link,
                participantCount: Math.max(1, participants.length),
                isPublic: true,
                status: 'active',
                updatedAt: Date.now()
            });
        };

        broadcastParty();
        const interval = setInterval(broadcastParty, 15000);
        return () => clearInterval(interval);
    }, [isHost, isJoined, roomCode, isPublic, partyName, user, currentSong, participants.length]);

    // Listen on lobby channel for public parties when browsing
    useEffect(() => {
        const lobbyChannel = supabase.channel('room:lobby');

        partyService.fetchPublicParties().then(parties => {
            if (parties.length > 0) {
                dispatch(setPublicParties(parties));
            }
        });

        lobbyChannel
            .on('broadcast', { event: 'party_update' }, ({ payload }) => {
                dispatch(addOrUpdatePublicParty(payload));
                // Play invitation/party alert sound for incoming session events
                soundService.playInvitationSound();
            })
            .on('broadcast', { event: 'party_ended' }, ({ payload }) => {
                dispatch(removePublicParty(payload.roomCode));
            })
            .subscribe();

        return () => {
            void supabase.removeChannel(lobbyChannel).catch((error) => {
                console.warn('[useSession] Failed to remove lobby channel:', error);
            });
        };
    }, [dispatch]);

    // Authoritative host broadcast with monotonic state version
    const broadcast = useCallback((type: string, payload: any) => {
        if (!channelRef.current || !isJoined) return;

        const isAuthoritativeHost = authoritativeHostIdRef.current === userId;
        if (!isAuthoritativeHost && type !== 'requestSync' && type !== 'reaction') return;

        stateVersionRef.current += 1;
        const nextVersion = stateVersionRef.current;
        if (isAuthoritativeHost && type !== 'requestSync' && type !== 'reaction') {
            dispatch(incrementStateVersion());
        }

        const verifiedHostId = authoritativeHostIdRef.current;

        channelRef.current.send({
            type: 'broadcast',
            event: 'sync',
            payload: {
                type,
                ...payload,
                senderId: userId,
                hostId: verifiedHostId,
                stateVersion: nextVersion,
                serverTimestamp: Date.now()
            }
        });
    }, [isJoined, userId, dispatch]);

    // Independent Song Resolution per Participant with Fallback
    const resolveAndPlayTrack = useCallback(async (trackData: any, shouldForcePlay = true) => {
        if (!trackData) return;
        try {
            dispatch(setSongUnavailable({ unavailable: false }));

            // 1. If track already has direct audio stream URL, play immediately
            if (trackData.music || trackData.downloadUrl) {
                dispatch(playMusic({ ...trackData, forcePlay: shouldForcePlay }));
                return;
            }

            // 2. Resolve complete metadata through MusicApiService
            if (trackData.id) {
                const apiRes = await musicApiService.fetchWithFallback(`/api/songs/${trackData.id}`);
                const rawSong = apiRes?.data?.[0] || apiRes?.data || apiRes;
                if (rawSong && (rawSong.downloadUrl || rawSong.music)) {
                    const normalized = mapApiSongToSong(rawSong, trackData.id, trackData);
                    dispatch(playMusic({ ...normalized, forcePlay: shouldForcePlay }));
                    return;
                }
            }

            // Fallback: Dispatch with best available metadata
            dispatch(playMusic({ ...trackData, forcePlay: shouldForcePlay }));
        } catch (err) {
            console.warn('[useSession] Song resolution failed for participant:', err);
            dispatch(setSongUnavailable({ unavailable: true, songName: trackData.name || 'Current Song' }));
        }
    }, [dispatch]);

    // Tiered Drift Correction Algorithm
    const handleDriftCorrection = useCallback((hostTime: number, broadcastTimestamp: number, hostSpeed = 1.0, songId?: string) => {
        // Latency estimation
        const networkLag = Math.max(0, (Date.now() - broadcastTimestamp) / 1000);
        const estimatedHostTime = hostTime + (networkLag * hostSpeed);
        const drift = Math.abs(currentTimeRef.current - estimatedHostTime);

        // Tier 1: Small drift (< 1.5 seconds) - Natural jitter, do nothing
        if (drift < 1.5) {
            restoreBaseSpeed();
            return;
        }

        // Tier 2: Moderate drift (1.5s - 4.0s) - Temporary gentle rate adjustment (0.98x - 1.02x)
        if (drift >= 1.5 && drift <= 4.0) {
            // If local audio is lagging behind, accelerate slightly (1.02x)
            // If local audio is ahead, decelerate slightly (0.98x)
            const multiplier = currentTimeRef.current < estimatedHostTime ? 1.02 : 0.98;
            const effectiveSpeed = Number((basePlaybackSpeedRef.current * multiplier).toFixed(3));

            dispatch(setTempRateMultiplier(multiplier));
            window.dispatchEvent(new CustomEvent('session-rate-adjustment', {
                detail: { rateMultiplier: multiplier, effectiveSpeed }
            }));

            // Bound correction duration to max 8 seconds, then restore user base speed
            if (tempRateTimeoutRef.current) clearTimeout(tempRateTimeoutRef.current);
            tempRateTimeoutRef.current = setTimeout(() => {
                restoreBaseSpeed();
            }, 8000);
            return;
        }

        // Tier 3: Large drift (> 4.0s) - Controlled seek directly to host position
        if (drift > 4.0) {
            restoreBaseSpeed();
            window.dispatchEvent(new CustomEvent('session-seek', {
                detail: { time: estimatedHostTime, songId: songId || currentSongRef.current?.id }
            }));
        }
    }, [dispatch, restoreBaseSpeed]);

    // Host Election Procedure (Triggered upon 30s grace expiry) - Strictly Database RPC Authoritative
    const executeHostElection = useCallback(async () => {
        try {
            const { data, error } = await supabase.rpc('elect_next_room_host', {
                target_room_code: roomCode
            });

            if (!error && data?.success) {
                if (data.new_host_id) {
                    authoritativeHostIdRef.current = data.new_host_id;
                    dispatch(setHostId(data.new_host_id));
                    cancelHostGracePeriod();
                    if (data.new_host_id === userId) {
                        dispatch(promoteToHost());
                    } else if (isHostRef.current) {
                        dispatch(demoteFromHost());
                    }
                    if (data.new_host_id === userId) {
                        if (channelRef.current) {
                            stateVersionRef.current += 1;
                            channelRef.current.send({
                                type: 'broadcast',
                                event: 'host_elected',
                                payload: {
                                    newHostId: userId,
                                    roomCode,
                                    stateVersion: stateVersionRef.current
                                }
                            });
                        }
                    }
                    return;
                } else if (data.status === 'closed') {
                    dispatch(leaveSession());
                    dispatch(setSessionError('Listening party ended: No eligible participants remain.'));
                    return;
                }
            } else {
                console.warn('[useSession] Host election RPC pending or retry needed:', error?.message);
            }
        } catch (err) {
            console.warn('[useSession] Host election RPC execution error:', err);
        }

        // Safety Guarantee: Do NOT independently promote a participant on the client.
        // Instead, remain in reconnecting/pending state and schedule a safe retry in 5 seconds.
        if (graceTimerRef.current) clearTimeout(graceTimerRef.current);
        graceTimerRef.current = setTimeout(() => {
            executeHostElection();
        }, 5000);
    }, [userId, roomCode, dispatch, cancelHostGracePeriod]);

    // Start 30-Second Host Grace Period
    const initiateHostGracePeriod = useCallback(() => {
        if (graceTimerRef.current) return; // Already running

        dispatch(setHostGracePeriod({ active: true, remaining: 30 }));
        let remaining = 30;

        graceIntervalRef.current = setInterval(() => {
            remaining -= 1;
            dispatch(setGraceSecondsRemaining(remaining));
            if (remaining <= 0) {
                if (graceIntervalRef.current) clearInterval(graceIntervalRef.current);
                graceIntervalRef.current = null;
            }
        }, 1000);

        graceTimerRef.current = setTimeout(() => {
            graceTimerRef.current = null;
            if (graceIntervalRef.current) {
                clearInterval(graceIntervalRef.current);
                graceIntervalRef.current = null;
            }
            executeHostElection();
        }, 30000);
    }, [dispatch, executeHostElection]);


    // Moderation Action: Kick participant from room (Server RPC Authenticated)
    const kickParticipant = useCallback(async (targetUserId: string) => {
        if (authoritativeHostIdRef.current !== userId || !targetUserId || targetUserId === userId) return;

        // The RPC is authoritative. Never fall back to an unauthenticated client broadcast.
        const { data, error } = await supabase.rpc('moderate_room_participant', {
            target_room_code: roomCode,
            target_user_id: targetUserId,
            moderation_action: 'kick'
        });
        if (error || !data?.success) {
            console.warn('[useSession] Server rejected participant kick:', error?.message || data?.message || 'Unknown error');
            return;
        }

        if (channelRef.current) {
            channelRef.current.send({
                type: 'broadcast',
                event: 'moderation',
                payload: { action: 'kick', targetUserId, roomCode, senderId: userId }
            });
        }
    }, [roomCode, userId]);

    // Moderation Action: Mute / Unmute room chat (Signed with host userId)
    const toggleRoomChatMute = useCallback(async (muted: boolean) => {
        if (authoritativeHostIdRef.current !== userId) return;

        const { data, error } = await supabase.rpc('set_room_chat_muted', {
            target_room_code: roomCode,
            is_muted: muted
        });
        if (error || !data?.success) {
            console.warn('[useSession] Server rejected chat mute update:', error?.message || data?.message || 'Unknown error');
            return;
        }

        dispatch(setChatMutedByHost(muted));
        if (channelRef.current) {
            channelRef.current.send({
                type: 'broadcast',
                event: 'moderation',
                payload: { action: 'mute_chat', isMuted: muted, roomCode, senderId: userId }
            });
        }
    }, [roomCode, userId, dispatch]);

    const sendMessage = useCallback((text: string) => {
        if (!channelRef.current || !isJoined || !text.trim()) return;

        // Disallow non-host chat if host has muted room chat
        if (isChatMutedByHost && !isHostRef.current) {
            return;
        }

        const msg = {
            id: Date.now().toString() + Math.random().toString(36).substring(7),
            userId,
            userName: user?.user_metadata?.full_name || 'Guest',
            avatar: user?.user_metadata?.avatar_url,
            text: text.trim(),
            timestamp: Date.now()
        };

        dispatch(addMessage(msg));

        channelRef.current.send({
            type: 'broadcast',
            event: 'chat',
            payload: msg
        });
    }, [isJoined, userId, user, dispatch, isChatMutedByHost]);

    const sendReaction = useCallback((emoji: string) => {
        if (!channelRef.current || !isJoined) return;

        const reaction = {
            emoji,
            userId: userId,
            userName: user?.user_metadata?.full_name || 'Guest',
            id: Date.now().toString() + Math.random().toString(36).substring(7)
        };

        dispatch(addReaction(reaction));
        setTimeout(() => {
            dispatch(removeReaction(reaction.id));
        }, 5000);

        channelRef.current.send({
            type: 'broadcast',
            event: 'reaction',
            payload: reaction
        });
    }, [isJoined, userId, user, dispatch]);

    const createPeerConnection = useCallback((peerId: string) => {
        if (peerConnectionsRef.current.has(peerId)) {
            return peerConnectionsRef.current.get(peerId)!;
        }

        const initialIce = iceServerService.getInitialIceServers();
        const pc = new RTCPeerConnection({
            iceServers: initialIce.iceServers,
            iceTransportPolicy: initialIce.iceTransportPolicy,
        });

        iceServerService.getIceServers().then((config) => {
            try {
                if (pc.setConfiguration && pc.signalingState !== 'closed') {
                    pc.setConfiguration({
                        iceServers: config.iceServers,
                        iceTransportPolicy: config.iceTransportPolicy,
                    });
                }
            } catch (err) {
                console.warn('[useSession] RTCPeerConnection setConfiguration error:', err);
            }
        });

        if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach(track => {
                pc.addTrack(track, localStreamRef.current!);
            });
        }

        pc.onicecandidate = (event) => {
            if (event.candidate && channelRef.current) {
                channelRef.current.send({
                    type: 'broadcast',
                    event: 'signal',
                    payload: {
                        targetId: peerId,
                        senderId: userId,
                        signalType: 'ice-candidate',
                        candidate: event.candidate
                    }
                });
            }
        };

        pc.ontrack = (event) => {
            const remoteAudio = new Audio();
            remoteAudio.srcObject = event.streams[0];
            remoteAudio.play().catch(e => console.warn('Remote audio autoplay prevented:', e));
        };

        peerConnectionsRef.current.set(peerId, pc);
        return pc;
    }, [userId]);

    const toggleCall = useCallback(async () => {
        if (isCallActive) {
            if (localStreamRef.current) {
                localStreamRef.current.getTracks().forEach(t => t.stop());
                localStreamRef.current = null;
            }
            peerConnectionsRef.current.forEach(pc => pc.close());
            peerConnectionsRef.current.clear();
            dispatch(setIsCallActive(false));
            dispatch(setIsMuted(false));
        } else {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
                localStreamRef.current = stream;
                dispatch(setIsCallActive(true));
                dispatch(setIsMuted(false));

                if (channelRef.current) {
                    channelRef.current.send({
                        type: 'broadcast',
                        event: 'signal',
                        payload: {
                            senderId: userId,
                            signalType: 'call-joined'
                        }
                    });
                }
            } catch (err) {
                console.error('Failed to get user microphone stream:', err);
                dispatch(setSessionError('Microphone permission rejected or unavailable.'));
            }
        }
    }, [isCallActive, userId, dispatch]);

    const toggleMute = useCallback(() => {
        if (localStreamRef.current) {
            const audioTrack = localStreamRef.current.getAudioTracks()[0];
            if (audioTrack) {
                audioTrack.enabled = !audioTrack.enabled;
                dispatch(setIsMuted(!audioTrack.enabled));
            }
        }
    }, [dispatch]);

    // Persist explicit room exits separately from channel teardown. The channel effect
    // also cleans up on ordinary dependency changes, so it must never end the party itself.
    useEffect(() => {
        const previous = previousSessionRef.current;
        const leftPreviousRoom = previous.isJoined
            && Boolean(previous.roomCode)
            && (!isJoined || previous.roomCode !== roomCode || previous.userId !== userId);

        if (leftPreviousRoom && previous.roomCode) {
            if (previous.isHost && previous.isPublic) {
                void partyService.broadcastPartyEnded(previous.roomCode);
            }
            if (previous.userId) {
                void supabase.rpc('leave_listening_room', {
                    target_room_code: previous.roomCode
                }).then(({ error }) => {
                    if (error) console.warn('[useSession] Could not persist room exit:', error.message);
                });
            }
        }

        previousSessionRef.current = { isJoined, roomCode, userId, isHost, isPublic };
    }, [isJoined, roomCode, userId, isHost, isPublic]);

    // Establish a database-backed membership before opening the private Realtime channel.
    // This also creates the listening_rooms row for authenticated private-room hosts.
    useEffect(() => {
        let cancelled = false;
        authoritativeHostIdRef.current = null;
        setRoomMembershipKey(null);

        if (!isJoined || !roomCode) return () => { cancelled = true; };
        if (!user?.id) {
            dispatch(setSessionError('Sign in is required to join a secure listening room.'));
            return () => { cancelled = true; };
        }

        const prepareMembership = async () => {
            try {
                if (isHostRef.current) {
                    const { error: roomCreateError } = await supabase.from('listening_rooms').upsert({
                        room_code: roomCode,
                        title: 'Listening Room',
                        host_id: user.id,
                        is_public: false,
                        status: 'active'
                    }, { onConflict: 'room_code', ignoreDuplicates: true });

                    if (roomCreateError) throw roomCreateError;
                }

                const { data, error } = await supabase.rpc('join_listening_room', {
                    target_room_code: roomCode
                });
                if (error || !data?.success || !data.host_id) {
                    throw error || new Error(data?.message || 'Room membership could not be verified');
                }
                if (cancelled) return;

                authoritativeHostIdRef.current = data.host_id;
                dispatch(setHostId(data.host_id));
                if (data.host_id === user.id) {
                    if (!isHostRef.current) dispatch(promoteToHost());
                } else if (isHostRef.current) {
                    dispatch(demoteFromHost());
                }
                if (data.settings && typeof data.settings.mute_chat === 'boolean') {
                    dispatch(setChatMutedByHost(data.settings.mute_chat));
                }
                setRoomMembershipKey(`${roomCode}:${user.id}`);
            } catch (error) {
                if (cancelled) return;
                authoritativeHostIdRef.current = null;
                console.error('[useSession] Secure room membership failed:', error);
                dispatch(setConnectionStatus('disconnected'));
                dispatch(setSessionError(error instanceof Error ? error.message : 'Unable to join this listening room.'));
            }
        };

        void prepareMembership();
        return () => {
            cancelled = true;
            authoritativeHostIdRef.current = null;
        };
    }, [isJoined, roomCode, user?.id, dispatch]);

    // Channel Subscription & Realtime Event Dispatcher
    useEffect(() => {
        const cleanupExistingChannel = async () => {
            if (channelRef.current) {
                const prev = channelRef.current;
                channelRef.current = null;
                try {
                    await supabase.removeChannel(prev);
                } catch (e) {
                    console.warn('Error removing channel:', e);
                }
            }
            if (roomCode) {
                const topic = `realtime:room:${roomCode}`;
                const existing = supabase.getChannels().find(c => c.topic === topic);
                if (existing) {
                    try {
                        await supabase.removeChannel(existing);
                    } catch (e) {
                        console.warn('Error removing existing topic channel:', e);
                    }
                }
            }
        };

        if (!isJoined || !roomCode) {
            cleanupExistingChannel();
            restoreBaseSpeed();
            cancelHostGracePeriod();
            return;
        }

        if (roomMembershipKey !== `${roomCode}:${user?.id || ''}`) return;

        let isCancelled = false;

        const topicPrefix = `realtime:room:${roomCode}`;
        const staleChannels = supabase.getChannels().filter(c => c.topic.startsWith(topicPrefix));
        staleChannels.forEach((staleChannel) => {
            void supabase.removeChannel(staleChannel).catch((error) => {
                console.warn('[useSession] Error removing stale channel:', error);
            });
        });

        authoritativeHostIdRef.current = null;
        const refreshRoomAuthority = async () => {
            const { data, error } = await supabase
                .from('listening_rooms')
                .select('id, host_id, co_host_ids, settings')
                .eq('room_code', roomCode)
                .maybeSingle();

            if (error || !data?.host_id) {
                authoritativeHostIdRef.current = null;
                if (error) console.warn('[useSession] Could not verify room host from database:', error.message);
                return null;
            }

            authoritativeHostIdRef.current = data.host_id;
            dispatch(setHostId(data.host_id));
            if (data.host_id === userId) {
                if (!isHostRef.current) dispatch(promoteToHost());
            } else if (isHostRef.current) {
                dispatch(demoteFromHost());
            }
            if (data.settings && typeof data.settings.mute_chat === 'boolean') {
                dispatch(setChatMutedByHost(data.settings.mute_chat));
            }
            return data;
        };

        const channel = supabase.channel(`room:${roomCode}`, {
            config: {
                private: true,
                presence: {
                    key: userId,
                },
                broadcast: {
                    self: false,
                },
            },
        });

        channel
            .on('presence', { event: 'sync' }, () => {
                const state = channel.presenceState();
                const parsedParticipants = Object.values(state).flat().map((p: any) => ({
                    id: p.id || userId,
                    name: p.name || 'User',
                    avatar: p.avatar,
                    isHost: Boolean(p.isHost),
                    role: p.role || (p.isHost ? 'host' : 'listener'),
                    joinedAt: p.joinedAt || new Date().toISOString()
                }));

                const uniqueParticipants = Array.from(
                    new Map(parsedParticipants.map(p => [p.id, p])).values()
                );

                dispatch(setParticipants(uniqueParticipants));
                dispatch(setConnectionStatus('connected'));

                // Detect Host Presence & Manage Grace Period
                if (uniqueParticipants.length > 0) {
                    const verifiedHostId = authoritativeHostIdRef.current;
                    const hostPresent = Boolean(verifiedHostId && uniqueParticipants.some(p => p.id === verifiedHostId));
                    if (hostPresent) {
                        cancelHostGracePeriod();
                    } else if (verifiedHostId && verifiedHostId !== userId) {
                        // Host missing - trigger 30s grace countdown before election
                        initiateHostGracePeriod();
                    }
                }
            })
            .on('broadcast', { event: 'moderation' }, ({ payload }) => {
                // Verify sender authorization: only the authenticated host can execute moderation actions!
                const authorizedHostId = authoritativeHostIdRef.current;

                if (!authorizedHostId || payload.senderId !== authorizedHostId) {
                    console.warn('[useSession] Rejected unauthorized moderation broadcast from:', payload.senderId);
                    return;
                }

                if (payload.action === 'kick' && payload.targetUserId === userId) {
                    // Never trust the broadcast alone: verify the kick against the
                    // participant row written by the authenticated moderation RPC.
                    void supabase.rpc('get_room_participant_status', {
                        target_room_code: roomCode
                    }).then(({ data, error }) => {
                        if (error) {
                            console.warn('[useSession] Could not verify room kick status:', error.message);
                            return;
                        }
                        if (data === 'kicked') {
                            dispatch(leaveSession());
                            dispatch(setSessionError('You have been removed from this party by the host.'));
                        }
                    });
                } else if (payload.action === 'mute_chat') {
                    // Read the persisted setting rather than trusting the broadcast value.
                    void refreshRoomAuthority();
                }
            })
            .on('broadcast', { event: 'sync' }, ({ payload }) => {
                if (payload.senderId === userId) return;

                // 1. Verify message sender matches active presence host FIRST (prevent unauthorized state desync attacks)
                if (payload.type !== 'requestSync' && payload.type !== 'reaction') {
                    const authorizedHostId = authoritativeHostIdRef.current;
                    if (!authorizedHostId || payload.senderId !== authorizedHostId) {
                        console.warn('[useSession] Rejected broadcast without database-confirmed host identity:', payload.senderId);
                        return;
                    }
                }

                // 2. Only after sender verification, reject stale state versions and update version
                if (!isHostRef.current && payload.stateVersion !== undefined) {
                    if (payload.stateVersion <= stateVersionRef.current) {
                        return; // Reject stale or out-of-order message
                    }
                    stateVersionRef.current = payload.stateVersion;
                    dispatch(setStateVersion(payload.stateVersion));
                }

                isInternalAction.current = true;

                switch (payload.type) {
                    case 'play':
                        if (payload.song) {
                            resolveAndPlayTrack(payload.song, true);
                        } else if (!isPlayingRef.current) {
                            dispatch(playMusic({ forcePlay: true }));
                        }
                        handleDriftCorrection(payload.time || 0, payload.serverTimestamp || Date.now(), payload.playbackSpeed || 1.0, payload.song?.id);
                        break;
                    case 'pause':
                        restoreBaseSpeed();
                        if (isPlayingRef.current) dispatch(pauseMusic());
                        break;
                    case 'seek':
                        handleDriftCorrection(payload.time, payload.serverTimestamp || Date.now(), payload.playbackSpeed || 1.0, payload.songId);
                        break;
                    case 'songChange':
                        restoreBaseSpeed();
                        resolveAndPlayTrack(payload.song, true);
                        break;
                    case 'queueUpdate':
                        if (payload.songs) dispatch(setSongs(payload.songs));
                        break;
                    case 'playbackSpeed':
                        if (payload.speed) {
                            dispatch(setPlaybackSpeed(payload.speed));
                        }
                        break;
                    case 'requestSync':
                        if (authoritativeHostIdRef.current === userId) {
                            broadcast('fullSync', {
                                song: currentSongRef.current,
                                isPlaying: isPlayingRef.current,
                                time: currentTimeRef.current,
                                songs: songsRef.current,
                                playbackSpeed: basePlaybackSpeedRef.current,
                                targetId: payload.senderId
                            });
                        }
                        break;
                    case 'fullSync':
                        if (!isHostRef.current && (payload.targetId === userId || !payload.targetId)) {
                            if (payload.songs) dispatch(setSongs(payload.songs));
                            if (payload.playbackSpeed) dispatch(setPlaybackSpeed(payload.playbackSpeed));
                            if (payload.song) {
                                resolveAndPlayTrack(payload.song, payload.isPlaying);
                                if (payload.isPlaying === false) {
                                    setTimeout(() => dispatch(pauseMusic()), 50);
                                }
                            }
                            handleDriftCorrection(payload.time || 0, payload.serverTimestamp || Date.now(), payload.playbackSpeed || 1.0, payload.song?.id);
                        }
                        break;
                }

                setTimeout(() => {
                    isInternalAction.current = false;
                }, 100);
            })
            .on('broadcast', { event: 'host_elected' }, () => {
                // Broadcast payloads are hints only. refreshRoomAuthority() applies the
                // verified host/demoted role from the database row.
                void refreshRoomAuthority().then((roomRow) => {
                    if (roomRow) cancelHostGracePeriod();
                });
            })
            .on('broadcast', { event: 'chat' }, ({ payload }) => {
                if (payload.userId === userId) return;
                dispatch(addMessage(payload));
            })
            .on('broadcast', { event: 'reaction' }, ({ payload }) => {
                if (payload.userId === userId) return;
                dispatch(addReaction(payload));
                setTimeout(() => {
                    dispatch(removeReaction(payload.id));
                }, 5000);
            })
            .on('broadcast', { event: 'signal' }, async ({ payload }) => {
                if (payload.senderId === userId) return;

                const { senderId, targetId, signalType, sdp, candidate } = payload;

                if (signalType === 'call-joined' && localStreamRef.current) {
                    const pc = createPeerConnection(senderId);
                    const offer = await pc.createOffer();
                    await pc.setLocalDescription(offer);

                    channel.send({
                        type: 'broadcast',
                        event: 'signal',
                        payload: {
                            targetId: senderId,
                            senderId: userId,
                            signalType: 'offer',
                            sdp: offer
                        }
                    });
                } else if (targetId === userId) {
                    if (signalType === 'offer') {
                        const pc = createPeerConnection(senderId);
                        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
                        const answer = await pc.createAnswer();
                        await pc.setLocalDescription(answer);

                        channel.send({
                            type: 'broadcast',
                            event: 'signal',
                            payload: {
                                targetId: senderId,
                                senderId: userId,
                                signalType: 'answer',
                                sdp: answer
                            }
                        });
                    } else if (signalType === 'answer') {
                        const pc = peerConnectionsRef.current.get(senderId);
                        if (pc) {
                            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
                        }
                    } else if (signalType === 'ice-candidate') {
                        const pc = peerConnectionsRef.current.get(senderId);
                        if (pc && candidate) {
                            await pc.addIceCandidate(new RTCIceCandidate(candidate));
                        }
                    }
                }
            })
            .subscribe(async (status, err) => {
                if (status === 'SUBSCRIBED') {
                    if (isCancelled) return;
                    dispatch(setConnectionStatus('connected'));
                    try {
                        const roomAuthority = await refreshRoomAuthority();
                        if (!roomAuthority) throw new Error('Room host authority could not be verified');
                        const isVerifiedHost = roomAuthority.host_id === userId;
                        const isVerifiedCoHost = Array.isArray(roomAuthority.co_host_ids)
                            && roomAuthority.co_host_ids.includes(userId);
                        await channel.track({
                            id: userId,
                            name: user?.user_metadata?.full_name || (isVerifiedHost ? 'Host' : 'Guest'),
                            avatar: user?.user_metadata?.avatar_url,
                            isHost: isVerifiedHost,
                            role: isVerifiedHost ? 'host' : (isVerifiedCoHost ? 'co-host' : 'listener'),
                            joinedAt: new Date().toISOString()
                        });

                    } catch (trackError) {
                        console.warn('Presence track error:', trackError);
                    }

                    if (!isHost) {
                        dispatch(setIsSyncing(true));
                        channel.send({
                            type: 'broadcast',
                            event: 'sync',
                            payload: { type: 'requestSync', senderId: userId }
                        });
                        setTimeout(() => dispatch(setIsSyncing(false)), 2000);
                    }
                } else if (status === 'CHANNEL_ERROR') {
                    console.error('Supabase channel error:', err);
                    dispatch(setConnectionStatus('disconnected'));
                    if (isHost) {
                        dispatch(setParticipants([{
                            id: userId,
                            name: user?.user_metadata?.full_name || 'Host',
                            avatar: user?.user_metadata?.avatar_url,
                            isHost: true,
                            role: 'host'
                        }]));
                    }
                } else if (status === 'TIMED_OUT' || status === 'CLOSED') {
                    dispatch(setConnectionStatus('connecting'));
                }
            });

        channelRef.current = channel;

        return () => {
            isCancelled = true;
            authoritativeHostIdRef.current = null;
            restoreBaseSpeed();
            cancelHostGracePeriod();

            // VIBE-BUG-007: Teardown WebRTC PeerConnections and MediaTracks on unmount
            if (localStreamRef.current) {
                localStreamRef.current.getTracks().forEach((t) => {
                    try {
                        t.stop();
                    } catch (e) {
                        console.warn('Error stopping session media track on unmount:', e);
                    }
                });
                localStreamRef.current = null;
            }

            peerConnectionsRef.current.forEach((pc) => {
                try {
                    pc.onicecandidate = null;
                    pc.ontrack = null;
                    pc.close();
                } catch (e) {
                    console.warn('Error closing session peer connection on unmount:', e);
                }
            });
            peerConnectionsRef.current.clear();

            void supabase.removeChannel(channel).catch((error) => {
                console.warn('[useSession] Error removing channel on unmount:', error);
            });
        };
    }, [
        roomCode,
        isJoined,
        isHost,
        user,
        userId,
        dispatch,
        isPublic,
        restoreBaseSpeed,
        cancelHostGracePeriod,
        handleDriftCorrection,
        resolveAndPlayTrack,
        initiateHostGracePeriod,
        createPeerConnection,
        roomMembershipKey,
        user?.id
    ]);

    // Periodically sync host position for continuous drift evaluation
    useEffect(() => {
        if (!isHost || !isJoined) return;

        const interval = setInterval(() => {
            if (isHostRef.current && isPlayingRef.current) {
                broadcast('seek', {
                    time: currentTimeRef.current,
                    songId: currentSongRef.current?.id,
                    playbackSpeed: basePlaybackSpeedRef.current
                });
            }
        }, 5000);

        return () => clearInterval(interval);
    }, [isHost, isJoined, broadcast]);

    // Reset temporary rate multiplier if session exits
    useEffect(() => {
        return () => {
            restoreBaseSpeed();
        };
    }, [restoreBaseSpeed]);

    return {
        broadcast,
        sendMessage,
        sendReaction,
        toggleCall,
        toggleMute,
        kickParticipant,
        toggleRoomChatMute,
        isInternalAction,
        restoreBaseSpeed
    };
};

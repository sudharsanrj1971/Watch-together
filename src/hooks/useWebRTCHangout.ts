import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Room as LiveKitRoom,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
} from 'livekit-client';
import type { RoomMember, RtcSignalPayload } from '../../extension/src/shared/types.ts';

interface UseWebRTCHangoutOptions {
  roomCode: string | null;
  sessionToken: string | null;
  selfId: string;
  members: RoomMember[];
  isSelfMutedByHost: boolean;
  micDeviceId: string;
  sendVoiceState: (voiceJoined: boolean, voiceMuted: boolean, isSpeaking: boolean, camEnabled?: boolean) => void;
  sendRtcSignal: (targetMemberId: string, signal: RtcSignalPayload) => void;
  setRtcSignalHandler: (handler: ((fromMemberId: string, signal: RtcSignalPayload) => void) | null) => void;
  onToast: (msg: string) => void;
}

const MAX_P2P_MESH_PARTICIPANTS = 6;
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export function useWebRTCHangout({
  roomCode,
  sessionToken,
  selfId,
  members,
  isSelfMutedByHost,
  micDeviceId,
  sendVoiceState,
  sendRtcSignal,
  setRtcSignalHandler,
  onToast,
}: UseWebRTCHangoutOptions) {
  const [voiceJoined, setVoiceJoined] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(true);
  const [camEnabled, setCamEnabled] = useState(false);
  const [pushToTalk, setPushToTalk] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceMode, setVoiceMode] = useState<'sfu' | 'p2p-capped'>('p2p-capped');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const liveKitRoomRef = useRef<LiveKitRoom | null>(null);
  const speakingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const closePeer = useCallback((peerId: string) => {
    const pc = peersRef.current.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      peersRef.current.delete(peerId);
    }
    setRemoteStreams((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  const disconnectSfu = useCallback(() => {
    const lk = liveKitRoomRef.current;
    if (lk) {
      lk.removeAllListeners();
      void lk.disconnect();
      liveKitRoomRef.current = null;
    }
  }, []);

  const stopHardware = useCallback(() => {
    if (speakingTimerRef.current) {
      clearInterval(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) track.stop();
      localStreamRef.current = null;
    }
    setLocalStream(null);
    disconnectSfu();
    for (const peerId of Array.from(peersRef.current.keys())) {
      closePeer(peerId);
    }
    setRemoteStreams({});
    setVoiceJoined(false);
    setVoiceMuted(true);
    setCamEnabled(false);
    setIsSpeaking(false);
  }, [closePeer, disconnectSfu]);

  const attachLocalTracks = useCallback((pc: RTCPeerConnection, stream: MediaStream | null) => {
    if (!stream) return;
    const senders = pc.getSenders();
    for (const track of stream.getTracks()) {
      const existing = senders.find((s) => s.track?.kind === track.kind);
      if (existing) {
        existing.replaceTrack(track).catch(() => {});
      } else {
        pc.addTrack(track, stream);
      }
    }
  }, []);

  const createPeerConnection = useCallback(
    (peerId: string, initiateOffer: boolean) => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      // Hard safety guard: never build >6 P2P connections in a 100+ user room
      if (peersRef.current.size >= MAX_P2P_MESH_PARTICIPANTS - 1) {
        return null;
      }

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      peersRef.current.set(peerId, pc);

      attachLocalTracks(pc, localStreamRef.current);

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          sendRtcSignal(peerId, {
            kind: 'ice',
            candidate: e.candidate.candidate,
            sdpMid: e.candidate.sdpMid,
            sdpMLineIndex: e.candidate.sdpMLineIndex,
          });
        }
      };

      pc.ontrack = (e) => {
        const stream = e.streams[0];
        if (!stream) return;
        setRemoteStreams((prev) => ({ ...prev, [peerId]: stream }));
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeer(peerId);
        }
      };

      if (initiateOffer && typeof RTCPeerConnection !== 'undefined') {
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer).then(() => offer))
          .then((offer) => {
            if (offer.sdp) {
              sendRtcSignal(peerId, { kind: 'offer', sdp: offer.sdp });
            }
          })
          .catch(() => {});
      }

      return pc;
    },
    [attachLocalTracks, closePeer, sendRtcSignal]
  );

  // Register P2P WebRTC signaling listener (only used in p2p-capped mode)
  useEffect(() => {
    setRtcSignalHandler((fromMemberId, signal) => {
      if (!voiceJoined || voiceMode === 'sfu' || typeof RTCPeerConnection === 'undefined') return;
      const pc = createPeerConnection(fromMemberId, false);
      if (!pc) return;
      if (signal.kind === 'offer') {
        pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp })
          .then(() => pc.createAnswer())
          .then((ans) => pc.setLocalDescription(ans).then(() => ans))
          .then((ans) => {
            if (ans.sdp) sendRtcSignal(fromMemberId, { kind: 'answer', sdp: ans.sdp });
          })
          .catch(() => {});
      } else if (signal.kind === 'answer') {
        pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp }).catch(() => {});
      } else if (signal.kind === 'ice') {
        pc.addIceCandidate({
          candidate: signal.candidate,
          sdpMid: signal.sdpMid ?? undefined,
          sdpMLineIndex: signal.sdpMLineIndex ?? undefined,
        }).catch(() => {});
      }
    });
    return () => setRtcSignalHandler(null);
  }, [createPeerConnection, sendRtcSignal, setRtcSignalHandler, voiceJoined, voiceMode]);

  // Connect to peers when running in P2P small-group mode (capped at 6 peers)
  useEffect(() => {
    if (!voiceJoined || voiceMode === 'sfu' || !selfId || typeof RTCPeerConnection === 'undefined') {
      return;
    }
    const activeVoicePeers = members
      .filter((m) => m.id !== selfId && m.voiceJoined)
      .slice(0, MAX_P2P_MESH_PARTICIPANTS - 1);
    const activePeerIds = new Set(activeVoicePeers.map((m) => m.id));

    for (const peerId of activePeerIds) {
      if (!peersRef.current.has(peerId)) {
        const shouldInitiate = selfId < peerId;
        createPeerConnection(peerId, shouldInitiate);
      }
    }
    for (const existingPeerId of Array.from(peersRef.current.keys())) {
      if (!activePeerIds.has(existingPeerId)) {
        closePeer(existingPeerId);
      }
    }
  }, [closePeer, createPeerConnection, members, selfId, voiceJoined, voiceMode]);

  useEffect(() => {
    if (!isSelfMutedByHost) return;
    setVoiceMuted(true);
    setIsSpeaking(false);
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getAudioTracks()) {
        track.enabled = false;
      }
    }
  }, [isSelfMutedByHost]);

  useEffect(() => {
    return () => {
      stopHardware();
    };
  }, [stopHardware]);

  const startSpeakingMeter = useCallback(
    (stream: MediaStream) => {
      if (speakingTimerRef.current) clearInterval(speakingTimerRef.current);
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx || stream.getAudioTracks().length === 0) return;

      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      const src = ctx.createMediaStreamSource(stream);
      src.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let lastSpoke = false;
      speakingTimerRef.current = setInterval(() => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const audioTrackEnabled = stream.getAudioTracks().some((t) => t.enabled);
        const active = audioTrackEnabled && rms > 0.035;
        if (active !== lastSpoke) {
          lastSpoke = active;
          setIsSpeaking(active);
          sendVoiceState(
            true,
            !audioTrackEnabled,
            active,
            stream.getVideoTracks().some((t) => t.enabled)
          );
        }
      }, 260);
    },
    [sendVoiceState]
  );

  const connectSfuIfAvailable = useCallback(
    async (stream: MediaStream | null): Promise<'sfu' | 'p2p-capped'> => {
      if (!roomCode || !sessionToken) return 'p2p-capped';
      try {
        const res = await fetch(`/api/rooms/${roomCode}/voice-token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
          },
          body: JSON.stringify({ sessionToken }),
        });
        if (!res.ok) return 'p2p-capped';
        const data = (await res.json()) as {
          mode: 'sfu' | 'p2p-capped';
          url?: string;
          token?: string;
        };
        if (data.mode !== 'sfu' || !data.url || !data.token) {
          setVoiceMode('p2p-capped');
          return 'p2p-capped';
        }

        const lk = new LiveKitRoom({
          adaptiveStream: true,
          dynacast: true,
        });
        liveKitRoomRef.current = lk;
        setVoiceMode('sfu');

        lk.on(
          RoomEvent.TrackSubscribed,
          (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
            const mediaTrack = track.mediaStreamTrack;
            if (!mediaTrack) return;
            setRemoteStreams((prev) => {
              const existing = prev[participant.identity];
              const nextStream = existing
                ? new MediaStream([...existing.getTracks(), mediaTrack])
                : new MediaStream([mediaTrack]);
              return { ...prev, [participant.identity]: nextStream };
            });
          }
        );

        lk.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
          setRemoteStreams((prev) => {
            if (!(participant.identity in prev)) return prev;
            const next = { ...prev };
            delete next[participant.identity];
            return next;
          });
        });

        await lk.connect(data.url, data.token);
        if (stream) {
          for (const track of stream.getTracks()) {
            await lk.localParticipant.publishTrack(track, {
              source: track.kind === 'video' ? Track.Source.Camera : Track.Source.Microphone,
            });
          }
        }
        return 'sfu';
      } catch {
        setVoiceMode('p2p-capped');
        return 'p2p-capped';
      }
    },
    [roomCode, sessionToken]
  );

  const toggleVoiceJoin = useCallback(async () => {
    if (voiceJoined) {
      stopHardware();
      sendVoiceState(false, true, false, false);
      onToast('Left hangout channel');
      return;
    }

    const activeVoiceCount = members.filter((m) => m.voiceJoined).length;

    setVoiceJoined(true);
    setVoiceMuted(false);
    sendVoiceState(true, false, false, false);

    let stream: MediaStream | null = null;
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: micDeviceId !== 'default' ? { deviceId: { exact: micDeviceId } } : true,
        });
        localStreamRef.current = stream;
        setLocalStream(stream);
        startSpeakingMeter(stream);
      } catch {
        setVoiceMuted(true);
        sendVoiceState(true, true, false, false);
      }
    } else {
      setVoiceMuted(true);
      sendVoiceState(true, true, false, false);
    }

    const resolvedMode = await connectSfuIfAvailable(stream);
    if (resolvedMode === 'sfu') {
      onToast('Connected to SFU voice hangout');
      return;
    }

    if (activeVoiceCount >= MAX_P2P_MESH_PARTICIPANTS) {
      onToast(
        `Joined listen-safe mode (P2P mesh capped at ${MAX_P2P_MESH_PARTICIPANTS} peers; configure LiveKit SFU for 100-user voice)`
      );
      return;
    }

    if (stream) {
      for (const pc of peersRef.current.values()) {
        attachLocalTracks(pc, stream);
      }
      onToast('Voice mic connected');
    } else {
      onToast('Joined in listen-only mode');
    }
  }, [
    attachLocalTracks,
    connectSfuIfAvailable,
    members,
    micDeviceId,
    onToast,
    sendVoiceState,
    startSpeakingMeter,
    stopHardware,
    voiceJoined,
  ]);

  const toggleVoiceMute = useCallback(() => {
    if (isSelfMutedByHost) {
      onToast('You are muted by the room host');
      return;
    }
    const nextMuted = !voiceMuted;
    setVoiceMuted(nextMuted);
    if (nextMuted) setIsSpeaking(false);
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getAudioTracks()) {
        track.enabled = !nextMuted;
      }
    }
    sendVoiceState(voiceJoined, nextMuted, false, camEnabled);
  }, [camEnabled, isSelfMutedByHost, onToast, sendVoiceState, voiceJoined, voiceMuted]);

  const toggleCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast('Camera API is unavailable in this browser');
      return;
    }

    if (camEnabled) {
      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getVideoTracks()) {
          t.stop();
          localStreamRef.current.removeTrack(t);
        }
        setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
      }
      setCamEnabled(false);
      sendVoiceState(voiceJoined, voiceMuted, isSpeaking, false);
      onToast('Camera turned off');
      return;
    }

    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' },
      });
      const videoTrack = camStream.getVideoTracks()[0];
      if (!videoTrack) return;

      const combined = localStreamRef.current
        ? new MediaStream([...localStreamRef.current.getAudioTracks(), videoTrack])
        : new MediaStream([videoTrack]);
      localStreamRef.current = combined;
      setLocalStream(combined);
      setVoiceJoined(true);
      setCamEnabled(true);
      if (liveKitRoomRef.current) {
        await liveKitRoomRef.current.localParticipant.publishTrack(videoTrack, {
          source: Track.Source.Camera,
        });
      } else {
        for (const pc of peersRef.current.values()) {
          attachLocalTracks(pc, combined);
        }
      }
      sendVoiceState(true, voiceMuted, isSpeaking, true);
      onToast('Camera enabled for hangout');
    } catch {
      onToast('Camera permission denied or no webcam found');
    }
  }, [attachLocalTracks, camEnabled, isSpeaking, onToast, sendVoiceState, voiceJoined, voiceMuted]);

  const handlePushToTalkHold = useCallback(
    (active: boolean) => {
      if (!voiceJoined || isSelfMutedByHost) return;
      setVoiceMuted(!active);
      setIsSpeaking(active);
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getAudioTracks()) {
          track.enabled = active;
        }
      }
      sendVoiceState(true, !active, active, camEnabled);
    },
    [camEnabled, isSelfMutedByHost, sendVoiceState, voiceJoined]
  );

  return {
    voiceJoined,
    voiceMuted,
    camEnabled,
    pushToTalk,
    isSpeaking,
    voiceMode,
    localStream,
    remoteStreams,
    setPushToTalk,
    stopHardware,
    toggleVoiceJoin,
    toggleVoiceMute,
    toggleCamera,
    handlePushToTalkHold,
  };
}

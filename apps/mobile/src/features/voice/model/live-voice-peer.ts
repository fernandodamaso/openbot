import type { MediaStream, MediaStreamTrack } from "react-native-webrtc";
import { gptLiveLevel } from "@/features/chat/model/gpt-live-conversation";
import { watchLive } from "@/features/watch/watch-native";
import { getLiveVoiceWebRtc, type LiveVoiceWebRtcModule } from "./live-voice-webrtc";

const EVENTS_CHANNEL = "oai-events";

export interface LiveVoicePeerEvents {
  message: (data: unknown) => void;
  replyReady: () => void;
  connected: () => void;
  failed: () => void;
}

export interface LiveVoicePeer {
  offer: () => Promise<string>;
  answer: (sdp: string) => Promise<void>;
  setMicrophone: (enabled: boolean) => void;
  setReplyAudible: (audible: boolean) => void;
  level: (speaking: boolean) => Promise<number>;
  close: () => void;
}

export async function phoneLivePeer(events: LiveVoicePeerEvents): Promise<LiveVoicePeer> {
  const webRtc = getLiveVoiceWebRtc();
  if (!webRtc) throw new Error("No WebRTC.");
  const microphone: MediaStream = await webRtc.mediaDevices.getUserMedia({ audio: true, video: false });
  try {
    return connectedPeer(webRtc, microphone, events);
  } catch (error) {
    stopMicrophone(microphone);
    throw error;
  }
}

function stopMicrophone(microphone: MediaStream): void {
  for (const track of microphone.getTracks()) track.stop();
  microphone.release();
}

function connectedPeer(
  webRtc: LiveVoiceWebRtcModule,
  microphone: MediaStream,
  events: LiveVoicePeerEvents,
): LiveVoicePeer {
  const connection = new webRtc.RTCPeerConnection();
  let reply: MediaStreamTrack | null = null;
  let audible = true;
  let closed = false;
  for (const track of microphone.getAudioTracks()) connection.addTrack(track, microphone);
  connection.addEventListener("track", (event) => {
    if (closed || event.track?.kind !== "audio") return;
    reply = event.track;
    reply.enabled = audible;
    events.replyReady();
  });
  connection.addEventListener("connectionstatechange", () => {
    if (closed) return;
    if (connection.connectionState === "connected") events.connected();
    else if (connection.connectionState === "failed") events.failed();
  });
  const channel = connection.createDataChannel(EVENTS_CHANNEL);
  channel.addEventListener("message", (event) => {
    if (!closed) events.message(event.data);
  });
  return {
    async offer() {
      const offer = await connection.createOffer({});
      await connection.setLocalDescription(offer);
      const sdp = connection.localDescription?.sdp ?? offer.sdp;
      if (!sdp) throw new Error("No offer.");
      return sdp;
    },
    answer: (sdp) => connection.setRemoteDescription({ type: "answer", sdp }),
    setMicrophone(enabled) {
      for (const track of microphone.getAudioTracks()) track.enabled = enabled;
    },
    setReplyAudible(next) {
      audible = next;
      if (reply) reply.enabled = next;
    },
    level: async (speaking) => {
      const reports: Map<string, unknown> = await connection.getStats();
      return gptLiveLevel(reports.values(), speaking);
    },
    close() {
      closed = true;
      channel.close();
      connection.close();
      stopMicrophone(microphone);
    },
  };
}

export async function watchLivePeer(events: LiveVoicePeerEvents): Promise<LiveVoicePeer> {
  const link = watchLive;
  if (!link) throw new Error("No watch voice.");
  let closed = false;
  let offered = false;
  let microphoneOn = false;
  let audible = true;
  const stopEvents = link.listen({
    message: (data) => {
      if (!closed) events.message(data);
    },
    state: (state) => {
      if (closed) return;
      if (state === "connected") events.connected();
      else if (state === "failed") events.failed();
    },
  });
  return {
    async offer() {
      const sdp = await link.offer();
      offered = true;
      if (!closed) {
        link.setAudible(audible);
        link.setMicrophone(microphoneOn);
      }
      return sdp;
    },
    answer: link.answer,
    setMicrophone(enabled) {
      microphoneOn = enabled;
      if (offered) link.setMicrophone(enabled);
    },
    setReplyAudible(next) {
      audible = next;
      if (offered) link.setAudible(next);
    },
    level: (speaking) => {
      const { microphone, reply } = link.levels();
      return Promise.resolve(speaking ? reply : microphone);
    },
    close() {
      closed = true;
      stopEvents();
      link.close();
    },
  };
}

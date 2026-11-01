# ADR 0010: Keep WSS for the phone MVP and gate WebRTC on measured needs

- Status: Accepted
- Date: 2026-11-01

## Context

The Manager phone is currently a push-to-talk PWA connected to a Desktop-local
STT → Manager → TTS pipeline. Its first weak-network failures were dominated by
bounded retries, stale socket takeover, project-level rather than run-level
conversation binding, and tunnel process exits. Those are recovery and identity
problems that changing the audio transport alone would not fix.

Public voice-agent stacks do not share one mandatory transport:

- [OpenAI's voice guide](https://developers.openai.com/api/docs/guides/voice-webrtc)
  recommends WebRTC for audio and uses a data channel for events; it also supports
  WebSockets and SIP telephony.
- [LiveKit Agents](https://docs.livekit.io/agents/) uses WebRTC between users and
  agents, HTTP/WebSockets to backends, and SIP for telephony.
- [Gemini Live API](https://ai.google.dev/gemini-api/docs/live-api) exposes a
  stateful WebSocket protocol and also documents third-party WebRTC integrations.
- [Pipecat's transport guide](https://docs.pipecat.ai/client/concepts/choosing-a-transport)
  recommends managed WebRTC for production clients, while reserving WebSocket
  primarily for server-to-server links.

## Decision

Keep authenticated WSS with streaming PCM for the current push-to-talk phone MVP.
Recovery must continue until the user hangs up, use a stable `callSessionId` for
same-call socket takeover, and bind the call to an exact `managerRunId` rather
than whichever Desk is live later. PIN rotation invalidates both online and
offline recovery state.

Desktop-owned `cloudflared` processes are supervised and restarted with capped
exponential backoff. A replacement Quick Tunnel is a **new pairing endpoint**:
the UI must require scanning the new QR code. Transparent recovery across tunnel
replacement requires a Named Tunnel with a fixed hostname; restarting a Quick
Tunnel must not be presented as restoring the old phone page.

Do not add a bare `RTCPeerConnection` implementation or a partially configured
WebRTC dependency without an end-to-end prototype.

## Re-evaluation triggers

Prototype WebRTC, preferably through managed LiveKit Cloud with TURN/SFU, when
one or more of these become true:

1. The product moves from push-to-talk to continuous full-duplex conversation or
   frequent barge-in.
2. Measurements show TCP head-of-line blocking, jitter, or packet-loss recovery
   causing unacceptable audio gaps after the WSS recovery fixes.
3. Wi-Fi/cellular handoff tests still miss the agreed recovery or audio-quality
   objectives with a fixed hostname and healthy tunnel.

The prototype must keep the existing local Manager and speech pipeline and be
compared against WSS on audio-gap duration, reconnection time, handoff success,
CPU use, data use, operational cost, and failure diagnostics. Continuous
full-duplex media is a trigger to evaluate WebRTC, not a reason to weaken the
explicit turn and permission boundaries elsewhere in ctx.

## Consequences

- The current change fixes call recovery without changing the local STT, Manager,
  TTS, tool, or permission architecture.
- WSS does not gain Opus, RTP jitter buffering, FEC/PLC, or ICE restart. Audio
  quality under loss therefore remains a measured follow-up concern.
- An interrupted recording or in-flight TTS segment is discarded rather than
  replayed as a valid instruction; the exact Manager conversation and client
  captions survive.
- Quick Tunnel users may need to pair again after a tunnel restart. Named Tunnel
  setup remains the stable-entry option.

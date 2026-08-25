# ADR 0007: Conversation models and local speech

- Status: Accepted
- Date: 2026-08-25

## Context

The first desktop implementation stored an OpenCode model on `TaskRecord`, copied
it into the active run once, and replaced the model picker with plain text after
the worktree existed. That made a model look like a worktree property even though
OpenCode accepts a model on every prompt sent to the same session.

The ctx memory interview also needs a lower-friction answer channel. Voice input
must remain local, must not give the sandboxed renderer filesystem or arbitrary
network access, and must not make speech inference block Electron's main process.

## Decision

### Model ownership

`TaskRecord.model` is the persisted default model for a conversation. It is
mutable until the task is accepted or abandoned. Changing it updates both the
persisted task and the active run's model. The next prompt uses the new value;
the worktree and OpenCode session remain unchanged.

The renderer obtains models from the project-scoped OpenCode catalog. It can only
send a validated `{ providerId, modelId }` pair or `null` through IPC.

### Speech boundary

Speech is an application service with separate speech-to-text and text-to-speech
provider contracts.

- The renderer records microphone audio and converts it to mono, 16 kHz, 16-bit
  PCM WAV.
- IPC accepts only WAV bytes, caps the payload at 16 MiB, and validates the
  sender.
- The default STT provider runs `onnx-community/whisper-base` through
  Transformers.js in an isolated Node worker. The model downloads to the app's
  user-data cache on first use, then inference runs locally and offline.
- Setting `CTX_STT_ENDPOINT` switches STT to a user-hosted whisper.cpp
  `/inference` endpoint. Only loopback HTTP(S) URLs are accepted.
- Electron grants only audio media requests from the trusted application
  renderer. Camera and other permissions remain denied.

TTS is intentionally a separate provider capability. ADR 0008 adds opt-in
kickoff playback through the local operating-system speech service without a
synthesis IPC. A future fully bundled provider can use sherpa-onnx with the
bilingual Kokoro model behind the existing synthesis contract.

## Guided ctx interview

The future voice interview should be a turn controller above the speech service:

1. Render and optionally synthesize one approved ctx question.
2. Record one answer, transcribe it locally, and place the transcript in the
   composer for human correction.
3. Submit only after explicit user confirmation.
4. Stop playback before recording and stop recording before playback.
5. Keep the existing bounded question count, evidence preview, skip action, and
   candidate approval rules unchanged.

Speech transports an answer. It never bypasses the deterministic ctx review
boundary or writes project memory directly.

## Consequences

- Users can change models inside an existing worktree conversation without
  losing session history.
- Voice input works without a cloud speech API. First use may take longer while
  the local model downloads.
- Speech model files live outside repositories and never enter Git state.
- Inference failures are isolated from the Electron UI and can be retried without
  restarting the task or OpenCode session.
- A packaged macOS build must provide `NSMicrophoneUsageDescription` before
  distribution.

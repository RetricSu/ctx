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
- The default STT provider runs `onnx-community/whisper-small` through
  Transformers.js in an isolated Node worker. The model downloads to the app's
  user-data cache on first use (~260 MB), then inference runs locally and offline.
  Transformers.js does not detect language itself, so the worker asks Whisper for
  the language token before transcribing. That keeps Chinese and English dictation
  working in the same composer. Traditional Chinese output is converted to
  simplified for the transcript.
- Setting `CTX_STT_ENDPOINT` switches STT to a user-hosted whisper.cpp
  `/inference` endpoint. Only loopback HTTP(S) URLs are accepted.
- The default TTS provider runs the int8 Chinese-English Kokoro v1.1 model
  through sherpa-onnx in the same isolated speech worker. Its roughly 147 MB
  package downloads into the app user-data cache on first playback; subsequent
  synthesis is local and offline.
- The worker returns PCM WAV bytes over IPC. The renderer owns only a temporary
  Blob URL and an `Audio` element, so model loading and native inference remain
  outside the sandboxed renderer.
- Kokoro uses the archive's bilingual dictionaries and Chinese phone/date/number
  FSTs. Synthesis calls sherpa's synchronous API inside the worker to avoid the
  native async binding's intermittent settlement failure; this cannot block the
  Electron main thread. External native buffers are disabled because Electron
  workers cannot safely expose them; the worker transfers its own WAV buffer
  instead. Derived cached token and Chinese lexicon files repair the archive's
  missing rhotic-schwa token and invalid question-mark mapping without modifying
  the downloaded model files.
- Electron grants only audio media requests from the trusted application
  renderer. Camera and other permissions remain denied.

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
- Voice input and playback work without a cloud speech API. Each model's first
  use may take longer while it downloads and warms up.
- Speech model files live outside repositories and never enter Git state.
- Inference failures are isolated from the Electron UI and can be retried without
  restarting the task or OpenCode session.
- A packaged macOS build must provide `NSMicrophoneUsageDescription` before
  distribution.

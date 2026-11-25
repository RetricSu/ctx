import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { AudioLines, LoaderCircle, Mic, Square } from "lucide-react";
import type { AgentRun } from "../../../shared/ipc.js";
import type { TaskTimelineItem } from "../task-timeline.js";
import { managerVoiceReply } from "../manager-voice.js";
import { useVoiceInput } from "../hooks/useVoiceInput.js";
import { prepareVoiceLead, type PreparedVoiceLead } from "../voice-reply-playback.js";
import { synthesizeLocalSpeech, useSpeechPlayback } from "../hooks/useSpeechPlayback.js";

export type ManagerVoicePhase = "starting" | "listening" | "waiting" | "speaking" | "paused";

interface PendingVoiceTurn {
  baseline: Set<string>;
  runId: string | null;
  message: string;
  prepared: PreparedVoiceLead | null;
}

export function ManagerVoiceConversation(props: {
  timeline: TaskTimelineItem[];
  runs: AgentRun[];
  onSend(text: string): Promise<string>;
  onRecover(text: string): void;
  onEnd(): void;
  onActivity(): void;
}): ReactElement {
  const [phase, setPhase] = useState<ManagerVoicePhase>("starting");
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [transcript, setTranscript] = useState("");
  const propsRef = useRef(props);
  propsRef.current = props;
  const mounted = useRef(false);
  const pending = useRef<PendingVoiceTurn | null>(null);
  const pause = useCallback((message: string) => {
    if (!mounted.current) return;
    pending.current = null;
    setNotice(message);
    setPhase("paused");
  }, []);
  const playback = useSpeechPlayback(pause);
  const voice = useVoiceInput({
    requireSynthesis: true,
    onError: pause,
    onRecordingLimit: () => {
      voiceRef.current.cancel();
      pause("Recording reached two minutes and was cancelled without sending. Resume when you’re ready.");
    },
    onTranscript: (text) => {
      if (!mounted.current) return;
      if (!text.trim()) {
        pause("No speech was recognized. Try again when you’re ready.");
        return;
      }
      setTranscript(text);
      setPhase("waiting");
      // Refresh the worker if a long recording outlived the idle timeout.
      void window.ctxDesktop?.prepareSpeechSynthesis().catch(() => undefined);
      const turn: PendingVoiceTurn = {
        baseline: new Set(propsRef.current.timeline.map((item) => item.id)),
        runId: null,
        message: text,
        prepared: null,
      };
      pending.current = turn;
      void propsRef.current.onSend(text).then((runId) => {
        if (!mounted.current || pending.current !== turn) return;
        turn.runId = runId;
        // Ensure the response is checked even if IPC resolved after the last event.
        setRevision((value) => value + 1);
      }).catch((error: unknown) => {
        if (!mounted.current || pending.current !== turn) return;
        propsRef.current.onRecover(text);
        pause(`Could not send. Your words are in the draft. ${error instanceof Error ? error.message : String(error)}`);
      });
    },
  });
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  useEffect(() => {
    mounted.current = true;
    setPhase("listening");
    void voiceRef.current.toggle();
    return () => { mounted.current = false; pending.current = null; };
  }, []);

  useEffect(() => {
    const turn = pending.current;
    if (phase !== "waiting" || !turn?.runId) return;
    const reply = managerVoiceReply(props.timeline, props.runs.find((run) => run.id === turn.runId), turn.baseline, turn.message);
    if (reply.kind === "waiting") {
      // Only playback of the final, confirmed answer is allowed. A lead from
      // narration or an interrupted turn is discarded by the text match.
      if (reply.lead && !turn.prepared) {
        turn.prepared = prepareVoiceLead(reply.lead, synthesizeLocalSpeech);
      }
      return;
    }
    pending.current = null;
    if (reply.kind === "attention") {
      pause(reply.message);
      props.onActivity();
      return;
    }
    setTranscript(reply.text);
    setNotice("");
    setPhase("speaking");
    playback.speak(reply.text, turn.prepared);
  }, [phase, revision, props.timeline, props.runs, props.onActivity, pause, playback.speak]);

  useEffect(() => {
    if (phase !== "waiting") return;
    const timer = setTimeout(() => {
      pause("Manager is taking longer than expected. Check Activity before sending another instruction.");
      propsRef.current.onActivity();
    }, 180_000);
    return () => clearTimeout(timer);
  }, [phase, pause]);

  // After actual playback ends (not just synthesis/LLM completion), listen again.
  const hadPlayback = useRef(false);
  useEffect(() => {
    if (phase !== "speaking") { hadPlayback.current = false; return; }
    if (playback.status === "preparing" || playback.status === "speaking") hadPlayback.current = true;
    else if (playback.status === "idle" && hadPlayback.current) {
      hadPlayback.current = false;
      setPhase("listening");
      void voiceRef.current.toggle();
    }
  }, [phase, playback.status]);

  const managerBusy = ["pending", "starting", "running", "checking", "needs_permission", "needs_input"].includes(props.runs.at(-1)?.status ?? "idle");
  useEffect(() => {
    if (phase !== "listening" || !managerBusy) return;
    voiceRef.current.cancel();
    pause("Manager is handling another request. Check Activity before continuing.");
    propsRef.current.onActivity();
  }, [phase, managerBusy, pause]);
  return <ManagerVoiceView phase={phase} voice={voice} playbackStatus={playback.status}
    transcript={transcript} notice={notice} managerBusy={managerBusy} onEnd={() => {
      mounted.current = false;
      pending.current = null;
      voice.cancel();
      playback.stop();
      props.onEnd();
    }}
    onAction={() => {
      if (phase === "speaking") playback.stop();
      if (phase === "paused" || phase === "speaking") { setNotice(""); setPhase("listening"); }
      void voice.toggle();
    }} />;
}

/** Shared by the live controller and visual fixtures, with no microphone side effects. */
export function ManagerVoiceView(props: {
  phase: ManagerVoicePhase;
  voice: Pick<ReturnType<typeof useVoiceInput>, "status" | "partialText" | "elapsedSeconds">;
  playbackStatus: ReturnType<typeof useSpeechPlayback>["status"];
  transcript: string;
  notice: string;
  managerBusy: boolean;
  onAction(): void;
  onEnd(): void;
}): ReactElement {
  const { phase, voice, transcript, notice } = props;
  const speaking = phase === "speaking";
  const recording = voice.status === "recording";
  const busy = voice.status === "checking" || voice.status === "transcribing" || phase === "waiting" || phase === "starting";
  return <div className="manager-voice-conversation">
    <div className="manager-overview" aria-live="polite">
      <p className="manager-overview-heading">{phase === "paused" ? "Conversation paused" : speaking ? (props.playbackStatus === "preparing" ? "Preparing my reply…" : "Manager is speaking") : phase === "waiting" ? "Thinking it through…" : voice.status === "transcribing" ? "Putting it into words…" : voice.status === "checking" || phase === "starting" ? "Preparing local speech…" : "I’m listening."}</p>
      <p className="manager-overview-hint manager-overview-transcript">{phase === "paused" ? notice : voice.partialText || transcript || "Speak naturally. Tap Send when you’ve finished."}</p>
    </div>
    <div className="manager-voice-action">
      <button className={`manager-voice-button state-${voice.status}`} type="button" disabled={busy || (phase === "paused" && props.managerBusy)}
        onClick={props.onAction}>
        {busy ? <LoaderCircle size={20} className="voice-spinner" /> : recording ? <Square size={15} fill="currentColor" /> : speaking ? <AudioLines size={20} /> : <Mic size={20} />}
        <span>{recording ? "Send voice message" : speaking ? "Stop reply & talk" : phase === "paused" ? "Resume conversation" : "Please wait"}</span>
      </button>
      <span className="manager-voice-note">{recording ? `${voice.elapsedSeconds}s · Tap to send` : "Local voice conversation"}</span>
      <button className="button-quiet" type="button" onClick={props.onEnd}>End conversation</button>
    </div>
  </div>;
}

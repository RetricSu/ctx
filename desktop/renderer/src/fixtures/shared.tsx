import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { AgentDefinition, AgentSquad, AgentRun, AgentRunConversationInsight, AgentRunStatus, AgentSnapshot, ContextGraphNode, DeliveryImpactCard, DeliveryReview, DesktopApi, RuntimeInventory, RuntimeModelCatalog, RuntimeTarget, ProjectFilePreview, ProjectContextSnapshot, SavedProject, TaskRecord, TaskStatus } from "../../../shared/ipc.js";
import { AgentControlPanel, type AgentControlTab } from "../components/WorkflowRail.js";

export const now = "2026-09-02T10:00:00.000Z";

export const runtimeTarget: RuntimeTarget = {
  runtimeId: "opencode",
  profileId: null,
  model: { providerId: "github", modelId: "gpt-5.2" },
  reasoningEffort: "high",
};

export const generalist: AgentDefinition = {
  id: "agent-generalist",
  name: "Generalist",
  description: "Pragmatic generalist Agent.",
  instructions: "Work as a pragmatic generalist. Inspect current evidence, keep changes scoped, and surface uncertainty clearly.",
  outputContract: "Return a concise summary of the work, changed files, checks run, and any unresolved risks.",
  icon: "bot",
  color: "#5b6ee1",
  status: "active",
  workspaceMode: "read_write",
  accessCeiling: "full",
  runtimeDefaults: null,
  createdAt: now,
  updatedAt: now,
};

export const reviewer: AgentDefinition = {
  ...generalist,
  id: "agent-reviewer",
  name: "Reviewer",
  color: "#26835d",
};

export const agentSnapshot: AgentSnapshot = {
  agentId: generalist.id,
  name: generalist.name,
  instructions: "",
  outputContract: "",
  workspaceMode: "read_write",
  accessCeiling: "full",
  continuity: [],
  capturedAt: now,
};

export function makeTask(status: TaskStatus): TaskRecord {
  return {
    id: "task-fixture",
    repoId: "repo-fixture",
    title: "Review the delivery check UI",
    checkCommand: "pnpm test",
    runtimeSelection: { mode: "inherit", target: null },
    ownerAgentId: generalist.id,
    agentSnapshot: null,
    status,
    ctxInit: "initialized",
    branchName: "ctx/task-fixture",
    baseHead: "6259768",
    worktreePath: "/tmp/ctx-fixture-worktree",
    createdAt: now,
    updatedAt: now,
    issue: null,
  };
}

export function makeFloorTask(id: string, status: TaskStatus, title: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  return {
    ...makeTask(status),
    id,
    title,
    statusChangedAt: now,
    ...extra,
  };
}

export function makeRun(attempt: number, status: AgentRunStatus, overrides: Partial<AgentRun> = {}): AgentRun {
  const done = ["completed", "failed", "stopped", "stale", "needs_attention"].includes(status);
  return {
    id: `run-${attempt}`,
    taskId: "task-fixture",
    attempt,
    lane: "main",
    agent: agentSnapshot,
    runtimeTarget,
    effectiveAccessMode: "full",
    status,
    sessionId: null,
    baseHead: "6259768",
    inputFingerprint: "in",
    outputFingerprint: done ? "out" : null,
    inputArtifactIds: [],
    outputArtifactIds: [],
    startedAt: `2026-09-02T09:0${attempt}:00.000Z`,
    updatedAt: now,
    completedAt: done ? `2026-09-02T09:1${attempt}:30.000Z` : null,
    issue: null,
    ...overrides,
  };
}

export const defaultRun = makeRun(1, "completed");

export const noop = () => undefined;

export const noopAsyncVoid = async () => undefined;

export function makeInsight(runId: string, usedTokens: number, windowTokens: number | null, modelFile: string): AgentRunConversationInsight {
  return {
    runId,
    usedTokens,
    windowTokens,
    conversationPath: `/Users/ctx-user/.pi/agent/sessions/${modelFile}.jsonl`,
    eventsPath: `/tmp/ctx-desktop/runs/${runId}/events.jsonl`,
  };
}

export const fixtureSideChatModelCatalog: RuntimeModelCatalog = {
  runtimeId: "opencode",
  profileId: null,
  models: [
    {
      runtimeId: "opencode",
      profileId: null,
      providerId: "anthropic",
      providerName: "Anthropic",
      modelId: "claude-3-5-sonnet",
      modelName: "Claude 3.5 Sonnet",
      status: "active",
      variants: [],
      reasoningEfforts: [],
      defaultReasoningEffort: null,
      isDefault: false,
    },
    {
      runtimeId: "opencode",
      profileId: null,
      providerId: "xai",
      providerName: "xAI",
      modelId: "grok-4.6",
      modelName: "Grok 4.6",
      status: "active",
      variants: [],
      reasoningEfforts: ["low", "medium", "high", "xhigh"],
      defaultReasoningEffort: "xhigh",
      isDefault: true,
    },
  ],
};

export function DeliveryPanel(props: {
  status: TaskStatus;
  initialTab?: AgentControlTab | undefined;
  initialActionForm?: "side" | "handoff" | "pair" | undefined;
  runs?: AgentRun[];
  focusedRunId?: string | null;
  review?: DeliveryReview | null;
  live?: { command: string; timeoutMs: number; output: string; startedAt: number } | null;
  liveSessions?: { taskId: string; runId: string; lane: "main" | "side" }[];
  runInsights?: Record<string, AgentRunConversationInsight>;
  sideChatSnippets?: Record<string, string | null>;
  onSendSideChatToMain?: (runId: string) => void;
  onRequestClaimUpdate?: (impact: DeliveryImpactCard) => void;
  accepting?: boolean;
  skipping?: boolean;
  deleteConfirming?: boolean;
  onDelete?: () => void;
  runtimeInventory?: RuntimeInventory | null;
  mockModels?: boolean;
  openSideChat?: boolean;
  openRuntimeMenu?: boolean;
  customizeRuntime?: boolean;
  openEscapeMenu?: boolean | undefined;
  escapeConfirming?: ("skip_check_merge" | "accept_without_merge" | "skip_check_accept") | undefined;
  onAcceptWithoutMerge?: (() => void) | undefined;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const [apiReady, setApiReady] = useState(!props.mockModels);

  useLayoutEffect(() => {
    if (!props.mockModels) return;
    const previous = window.ctxDesktop;
    const api: Pick<DesktopApi, "listRuntimeModels"> = {
      listRuntimeModels: async () => fixtureSideChatModelCatalog,
    };
    window.ctxDesktop = { ...previous, ...api } as DesktopApi;
    setApiReady(true);
    return () => {
      if (previous) window.ctxDesktop = previous;
      else delete window.ctxDesktop;
    };
  }, [props.mockModels]);

  useEffect(() => {
    if (!apiReady) return;
    if (props.openSideChat) {
      const button = hostRef.current?.querySelector<HTMLButtonElement>('button[aria-controls="agent-action-side-form"]');
      button?.click();
      if (props.customizeRuntime) {
        requestAnimationFrame(() => {
          hostRef.current?.querySelector<HTMLButtonElement>(".runtime-inherit-button")?.click();
          if (props.openRuntimeMenu) {
            requestAnimationFrame(() => {
              hostRef.current?.querySelector<HTMLDetailsElement>(".agent-control-runtime-picker details.runtime-picker")?.setAttribute("open", "");
            });
          }
        });
      } else if (props.openRuntimeMenu) {
        requestAnimationFrame(() => {
          hostRef.current?.querySelector<HTMLDetailsElement>(".agent-control-runtime-picker details.runtime-picker")?.setAttribute("open", "");
        });
      }
    }
  }, [apiReady, props.openSideChat, props.openRuntimeMenu, props.customizeRuntime]);

  if (!apiReady) return <div ref={hostRef} />;

  return (
    <div ref={hostRef}>
      <AgentControlPanel
        {...(props.initialTab ? { initialTab: props.initialTab } : {})}
        {...(props.initialActionForm ? { initialActionForm: props.initialActionForm } : {})}
        task={makeTask(props.status)}
        agent={generalist}
        agents={[generalist, reviewer]}
        runs={props.runs ?? [defaultRun]}
        liveSessions={props.liveSessions ?? []}
        deliveryReview={props.review ?? null}
        liveDeliveryCheck={props.live ?? null}
        deliveryCheckTimeoutMs={120_000}
        busy={props.accepting === true}
        deliveryAccepting={props.accepting === true}
        deliverySkippingCheck={props.skipping === true}
        {...(props.openEscapeMenu !== undefined ? { openEscapeMenu: props.openEscapeMenu } : {})}
        {...(props.escapeConfirming !== undefined ? { escapeConfirming: props.escapeConfirming } : {})}
        handoffProgress={null}
        canResolveDelivery={true}
        runtimeInventory={props.runtimeInventory !== undefined ? props.runtimeInventory : null}
        open={true}
        focusedRunId={props.focusedRunId ?? null}
      {...(props.runInsights ? { runInsights: props.runInsights } : {})}
      {...(props.sideChatSnippets ? { sideChatSnippets: props.sideChatSnippets } : {})}
      {...(props.onSendSideChatToMain ? { onSendSideChatToMain: props.onSendSideChatToMain } : {})}
      onOpenChange={noop}
      onStartSideChat={noop}
      onCreateHandoffTask={noop}
      onOpenSideChat={noop}
      onOpenRun={noop}
      onSelectLinkedTask={noop}
      onRetry={noop}
      onStop={noop}
      onDelete={props.onDelete ?? noop}
      deleteConfirming={props.deleteConfirming}
      onAbandon={noop}
      onVerifyImpact={noop}
      onRequestClaimUpdate={props.onRequestClaimUpdate ?? noop}
      onFinish={noop}
      onSkipCheck={noop}
      onAcceptWithoutMerge={props.onAcceptWithoutMerge ?? noop}
      onSendDeliveryFeedback={noop}
      onStopDeliveryCheck={noop}
    />
    </div>
  );
}

export const reviewerSnapshot: AgentSnapshot = {
  ...agentSnapshot,
  agentId: reviewer.id,
  name: reviewer.name,
};

export const builder: AgentDefinition = {
  ...generalist,
  id: "agent-builder",
  name: "Builder",
  color: "#b4690e",
  icon: "hammer",
};

export const qa: AgentDefinition = {
  ...generalist,
  id: "agent-qa",
  name: "QA",
  color: "#7a5af8",
  icon: "check",
};

export const teamAgents = [builder, generalist, qa, reviewer];

export type FixtureAgent = AgentDefinition & { previewUrl?: string | null };

export const avatarDataUrl = (initial: string, fill: string): string =>
  `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'><rect width='64' height='64' rx='14' fill='${fill}'/><text x='32' y='43' text-anchor='middle' font-size='28' font-family='sans-serif' fill='%23fff'>${initial}</text></svg>`;

export const forge: FixtureAgent = {
  ...builder,
  id: "agent-forge",
  name: "Forge",
  description: "Turns the leader's split work into code.",
  avatar: { storageId: "a".repeat(64), mimeType: "image/png" },
  previewUrl: avatarDataUrl("F", "%23b4690e"),
};

export const maestro: FixtureAgent = {
  ...generalist,
  id: "agent-maestro",
  name: "Maestro",
  description: "Squad leader: planner for the product and the code.",
  icon: "sparkles",
  avatar: { storageId: "b".repeat(64), mimeType: "image/webp" },
  previewUrl: avatarDataUrl("M", "%237a5af8"),
};

export const deliverySquad: AgentSquad = {
  id: "squad-delivery",
  name: "Delivery",
  description: "Leader plus reviewer",
  icon: "sparkles",
  color: "#27856f",
  status: "active",
  leaderAgentId: generalist.id,
  memberAgentIds: [generalist.id, reviewer.id],
  protocol: "leader_dispatch",
  createdAt: now,
  updatedAt: now,
};

export const composerRosterAgents: FixtureAgent[] = [
  generalist,
  qa,
  reviewer,
  { ...builder, id: "agent-jackwork", name: "Jackwork", description: "Hands-on implementation teammate. Ships both the happy path and the edges." },
  { ...generalist, id: "agent-wolong", name: "Wolong", description: "Squad leader: product and technical command.", icon: "sparkles", color: "#7aa87a" },
  { ...builder, id: "agent-zilong", name: "Zilong", description: "Executor with a high ceiling for follow-through.", color: "#8bb8e8" },
  { ...reviewer, id: "agent-simayi", name: "Sima Yi", description: "Independent reviewer of the terminal plan.", icon: "search", color: "#e8a0a0" },
  maestro,
  forge,
  { ...reviewer, id: "agent-sentinel", name: "Sentinel", description: "Reviews correctness, quality, and maintainability." },
];

export const sidebarProject: SavedProject = {
  repoId: "repo-fixture",
  repoRoot: "/tmp/ctx-fixture",
  name: "ctx",
  kind: "repo",
  branch: "main",
  head: "6259768",
  hasCommit: true,
  dirty: false,
  dirtySummary: [],
  ctxStatus: "clean",
  ctxSummary: "",
  canCreateTask: true,
  issue: null,
  checkedAt: now,
  updatedAt: now,
  acceptCheck: "",
  acceptCheckTimeoutMs: 120_000,
};

export const sidebarProjects: SavedProject[] = [sidebarProject];

export function makeRuntimeInventory(compatible: boolean): RuntimeInventory {
  const descriptor = (id: "opencode" | "codex" | "pi" | "omp" | "dsh" | "agy", label: string) => ({
    id,
    label,
    profiles: [],
    installed: true,
    compatible,
    expectedVersion: "1.0.0",
    binaryPath: `/usr/local/bin/${id}`,
    version: "1.0.0",
    issue: compatible ? null : `${label} needs an update.`,
  });
  return {
    runtimes: [descriptor("opencode", "opencode"), descriptor("codex", "codex"), descriptor("pi", "pi"), descriptor("omp", "Oh My Pi"), descriptor("dsh", "dsh"), descriptor("agy", "Antigravity")],
  };
}

export const contextFixtureNodes: ContextGraphNode[] = [
  {
    id: "product.claims-not-notes",
    type: "decision",
    lifecycle: "active",
    policy: "blocking",
    claim: "Ctx stores atomic claims rather than free-form project notes.",
    why: "Claims can be validated, linked, invalidated, reviewed, and retrieved with lower noise than broad summaries.",
    owner: "product",
    anchors: [{ path: "docs/adr/0002-claims-not-notes.md", watch: "file", lineStart: null, lineEnd: null, note: null }],
    edges: [],
    tags: ["product"],
    health: "clean",
    causes: [],
    filePath: "docs/adr/0002-claims-not-notes.md",
    fileHash: "fixture-claims-hash",
  },
  {
    id: "product.deterministic-core",
    type: "decision",
    lifecycle: "active",
    policy: "blocking",
    claim: "The ctx core must not call an LLM.",
    why: "Context validity must be reproducible in CI and trusted by both humans and agents.",
    owner: "product",
    anchors: [{ path: "src/core.ts", watch: "file", lineStart: null, lineEnd: null, note: null }],
    edges: [{ type: "constrains", target: "product.claims-not-notes", note: null }],
    tags: ["architecture"],
    health: "clean",
    causes: [],
    filePath: "src/core.ts",
    fileHash: "fixture-core-hash",
  },
];

export const contextFixtureSnapshot: ProjectContextSnapshot = {
  repoId: "repo-fixture",
  repoRoot: "/repos/ctx",
  status: "clean",
  summary: "2 active claims · verified against current evidence.",
  nodes: contextFixtureNodes,
  edges: [{ source: "product.deterministic-core", type: "constrains", target: "product.claims-not-notes", note: null }],
  diagnostics: [],
  counts: { total: 2, active: 2, impacted: 0, blockingImpacted: 0 },
  loadedAt: now,
};

export function makeFilePreview(overrides: Partial<ProjectFilePreview> = {}): ProjectFilePreview {
  return {
    repoId: "repo-fixture",
    path: "src/app.ts",
    name: "app.ts",
    status: "clean",
    kind: "text",
    bytes: 84,
    truncated: false,
    content: "export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n",
    original: null,
    additions: null,
    deletions: null,
    mimeType: null,
    image: null,
    ...overrides,
  };
}

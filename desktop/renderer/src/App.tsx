import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import type {
  CandidateRecord,
  SourceInventory,
  TaskBriefing,
  TaskRunEvent,
  CtxInitPreview,
  DeliveryReview,
  OpenCodeModelCatalog,
  OpenCodeModelOption,
  ProvisionalDecision,
  ProjectPreflight,
  RuntimeInspection,
  TaskRecord,
} from "../../shared/ipc.js";

type RuntimeState =
  | { status: "checking"; inspection: null; message: string }
  | { status: "ready"; inspection: RuntimeInspection; message: string }
  | { status: "blocked"; inspection: RuntimeInspection | null; message: string };

interface CommandItem {
  id: string;
  label: string;
  detail: string;
  disabled?: boolean;
  action: () => void;
}

const emptyInspection: RuntimeInspection = {
  installed: false,
  compatible: false,
  expectedVersion: "1.17.15",
  binaryPath: null,
  version: null,
  issue: "Runtime has not been checked yet.",
};
const DEFAULT_MODEL_KEY = "__opencode_default__";

export function App(): ReactElement {
  const [runtime, setRuntime] = useState<RuntimeState>({
    status: "checking",
    inspection: null,
    message: "Checking OpenCode runtime...",
  });
  const [project, setProject] = useState<ProjectPreflight | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [ctxPreview, setCtxPreview] = useState<CtxInitPreview | null>(null);
  const [sourceInventory, setSourceInventory] = useState<SourceInventory | null>(null);
  const [candidates, setCandidates] = useState<CandidateRecord[]>([]);
  const [briefing, setBriefing] = useState<TaskBriefing | null>(null);
  const [runEvents, setRunEvents] = useState<TaskRunEvent[]>([]);
  const [deliveryReview, setDeliveryReview] = useState<DeliveryReview | null>(null);
  const [followupMessage, setFollowupMessage] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [checkCommand, setCheckCommand] = useState("pnpm run check");
  const [modelCatalog, setModelCatalog] = useState<OpenCodeModelCatalog | null>(null);
  const [selectedModelKey, setSelectedModelKey] = useState(DEFAULT_MODEL_KEY);
  const [modelCatalogState, setModelCatalogState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activeCommand, setActiveCommand] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedTaskIdentityRef = useRef<string | null>(null);
  const sourceDiscoveryRequestRef = useRef(0);

  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? tasks[0] ?? null;
  selectedTaskIdentityRef.current = selectedTask?.id ?? null;
  const currentSourceInventory = sourceInventory?.taskId === selectedTask?.id ? sourceInventory : null;
  const canStartTask = selectedTask
    ? ["ready_to_run", "needs_attention"].includes(selectedTask.status)
    : false;
  const canReviewTask = selectedTask
    ? ["ready_to_run", "needs_attention", "delivery_review"].includes(selectedTask.status)
    : false;
  const canResolveDelivery = selectedTask?.status === "delivery_review";

  const refreshTasks = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    const nextTasks = await api.listTasks();
    setTasks(nextTasks);
    setSelectedTaskId((current) => {
      if (current && nextTasks.some((task) => task.id === current)) return current;
      return nextTasks[0]?.id ?? null;
    });
  }, []);

  const inspectRuntime = useCallback(async () => {
    setRuntime({
      status: "checking",
      inspection: null,
      message: "Checking OpenCode runtime...",
    });
    try {
      const api = window.ctxDesktop;
      if (!api) throw new Error("Desktop preload API is unavailable.");
      const inspection = await api.inspectRuntime();
      setRuntime({
        status: inspection.compatible ? "ready" : "blocked",
        inspection,
        message: inspection.compatible
          ? "OpenCode runtime is ready."
          : inspection.issue ?? "OpenCode runtime is not ready.",
      });
    } catch (error) {
      setRuntime({
        status: "blocked",
        inspection: null,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, []);

  const chooseProject = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("choose");
    setMessage(null);
    try {
      const result = await api.chooseProject();
      if (!result.cancelled && result.project) {
        setProject(result.project);
        setMessage("Repository preflight complete.");
      }
      await refreshTasks();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  const refreshProject = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !project) return;
    setBusyAction("refresh-project");
    setMessage(null);
    try {
      setProject(await api.refreshProject(project.repoId));
      await refreshTasks();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [project, refreshTasks]);

  const createTask = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !project) return;
    setBusyAction("create-task");
    setMessage(null);
    setCtxPreview(null);
    try {
      const task = await api.createTask({
        repoId: project.repoId,
        title: taskTitle,
        checkCommand,
        model: modelRefFromKey(selectedModelKey),
      });
      await refreshTasks();
      setSelectedTaskId(task.id);
      setTaskTitle("");
      setMessage("Task worktree created from the selected HEAD.");
      if (task.ctxInit === "pending") {
        setCtxPreview(await api.previewCtxInit(task.id));
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [checkCommand, project, refreshTasks, selectedModelKey, taskTitle]);

  const previewCtxInit = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("preview-ctx");
    setMessage(null);
    try {
      setCtxPreview(await api.previewCtxInit(taskId));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, []);

  const confirmCtxInit = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("confirm-ctx");
    setMessage(null);
    try {
      const task = await api.confirmCtxInit(taskId);
      await refreshTasks();
      setSelectedTaskId(task.id);
      setCtxPreview(null);
      setMessage("ctx initialized inside the task worktree.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  const loadCandidates = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setCandidates(await api.listCandidates(taskId));
  }, []);

  const discoverSources = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    const requestId = ++sourceDiscoveryRequestRef.current;
    setBusyAction("discover-sources");
    setMessage(null);
    try {
      const inventory = await api.discoverSources(taskId);
      if (
        requestId !== sourceDiscoveryRequestRef.current ||
        selectedTaskIdentityRef.current !== taskId ||
        inventory.taskId !== taskId
      ) return;
      setSourceInventory(inventory);
      setMessage("High-signal source inventory refreshed.");
    } catch (error) {
      if (requestId === sourceDiscoveryRequestRef.current && selectedTaskIdentityRef.current === taskId) {
        setMessage(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (requestId === sourceDiscoveryRequestRef.current) {
        setBusyAction((current) => current === "discover-sources" ? null : current);
      }
    }
  }, []);

  const generateCandidates = useCallback(async (taskId: string, inventoryHash: string, previewToken: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("generate-candidates");
    setMessage(null);
    try {
      const result = await api.generateCandidates({ taskId, inventoryHash, previewToken });
      await loadCandidates(taskId);
      setMessage(`Candidate pass complete: ${result.candidates.length} valid, ${result.rejected.length} rejected.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [loadCandidates]);

  const decideCandidate = useCallback(async (
    candidateId: string,
    decision: "protect" | "task" | "ignore",
  ) => {
    const api = window.ctxDesktop;
    if (!api || !selectedTask) return;
    setBusyAction(candidateId);
    setMessage(null);
    try {
      if (decision === "protect") await api.protectCandidate(candidateId);
      if (decision === "task") await api.useCandidateForTask(candidateId);
      if (decision === "ignore") await api.ignoreCandidate(candidateId);
      await loadCandidates(selectedTask.id);
      setBriefing(null);
      setMessage("Candidate decision recorded.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [loadCandidates, selectedTask]);

  const buildBriefing = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("build-briefing");
    setMessage(null);
    try {
      setBriefing(await api.buildTaskBriefing(taskId));
      setMessage("Task briefing built from accepted and task-only context.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, []);

  const runTask = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("run-task");
    setMessage(null);
    try {
      await api.runTask(taskId);
      await refreshTasks();
      setMessage("OpenCode implementation session started.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  const stopTask = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("stop-task");
    setMessage(null);
    try {
      const task = await api.stopTask(taskId);
      await refreshTasks();
      setSelectedTaskId(task.id);
      setMessage("OpenCode session stopped. Inspect the worktree before continuing.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  const sendFollowup = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api || !followupMessage.trim()) return;
    setBusyAction("follow-up");
    setMessage(null);
    try {
      await api.sendTaskFollowup({ taskId, message: followupMessage });
      setFollowupMessage("");
      await refreshTasks();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [followupMessage, refreshTasks]);

  const respondPermission = useCallback(async (event: Extract<TaskRunEvent, { kind: "permission" }>, reply: "once" | "reject") => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction(event.request.requestId);
    setMessage(null);
    try {
      await api.respondTaskPermission({
        taskId: event.taskId,
        sessionId: event.request.sessionId,
        requestId: event.request.requestId,
        reply,
      });
      await refreshTasks();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  const runDeliveryReview = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("delivery-review");
    setMessage(null);
    try {
      setDeliveryReview(await api.runDeliveryReview(taskId));
      await refreshTasks();
      setMessage("Delivery review refreshed.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  const recordProvisionalDecision = useCallback(async (taskId: string, decision: ProvisionalDecision) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("provisional");
    setMessage(null);
    try {
      setDeliveryReview(await api.recordProvisionalDecision({ taskId, decision }));
      setMessage("Provisional decision recorded before reviewing ctx impacts.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, []);

  const verifyImpact = useCallback(async (taskId: string, claimId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction(claimId);
    setMessage(null);
    try {
      setDeliveryReview(await api.verifyImpactedClaim({ taskId, claimId }));
      await refreshTasks();
      setMessage("Claim verified after explicit review.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  const acceptDelivery = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("accept-delivery");
    setMessage(null);
    try {
      await api.acceptDelivery(taskId);
      await refreshTasks();
      setMessage("Delivery accepted and local receipt recorded.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  useEffect(() => {
    void inspectRuntime();
    void refreshTasks();
  }, [inspectRuntime, refreshTasks]);

  useEffect(() => {
    const api = window.ctxDesktop;
    const repoId = project?.repoId;
    if (!api || !repoId || runtime.status !== "ready") {
      setModelCatalog(null);
      setModelCatalogState("idle");
      return;
    }
    let cancelled = false;
    setModelCatalogState("loading");
    void api.listRuntimeModels(repoId).then((catalog) => {
      if (cancelled) return;
      setModelCatalog(catalog);
      setModelCatalogState("ready");
      setSelectedModelKey((current) => current === DEFAULT_MODEL_KEY || catalog.models.some((model) => modelKey(model) === current)
        ? current
        : DEFAULT_MODEL_KEY);
    }).catch(() => {
      if (cancelled) return;
      setModelCatalog(null);
      setModelCatalogState("error");
      setSelectedModelKey(DEFAULT_MODEL_KEY);
    });
    return () => { cancelled = true; };
  }, [project?.repoId, runtime.status]);

  const selectedTaskIdentity = selectedTask?.id ?? null;
  const selectedTaskCtxInit = selectedTask?.ctxInit ?? null;

  useEffect(() => {
    if (!selectedTask || selectedTaskCtxInit !== "pending") {
      setCtxPreview(null);
      return;
    }
    void previewCtxInit(selectedTask.id);
  }, [previewCtxInit, selectedTaskIdentity, selectedTaskCtxInit]);

  useEffect(() => {
    sourceDiscoveryRequestRef.current += 1;
    setSourceInventory(null);
    setBriefing(null);
    setRunEvents([]);
    setDeliveryReview(null);
    if (selectedTask) {
      void loadCandidates(selectedTask.id);
    } else {
      setCandidates([]);
    }
  }, [loadCandidates, selectedTaskIdentity]);

  useEffect(() => {
    const api = window.ctxDesktop;
    if (!api) return;
    return api.onTaskEvent((event) => {
      setRunEvents((current) => [...current.slice(-120), event]);
      if (event.kind === "status" || event.kind === "permission" || event.kind === "permission-replied" || event.kind === "error") {
        void refreshTasks();
      }
      if (event.kind === "delivery-review") {
        setDeliveryReview(event.review);
        void refreshTasks();
      }
    });
  }, [refreshTasks]);

  const commands = useMemo<CommandItem[]>(
    () => [
      {
        id: "project",
        label: "Select repository",
        detail: "Open a native picker and run a local Git preflight.",
        action: () => {
          setPaletteOpen(false);
          void chooseProject();
        },
      },
      {
        id: "runtime",
        label: "Check OpenCode runtime",
        detail: "Verify the exact 1.17.15 binary before project work.",
        action: () => {
          setPaletteOpen(false);
          void inspectRuntime();
        },
      },
      {
        id: "task",
        label: "Create task worktree",
        detail: "Requires a clean primary checkout and a task title.",
        disabled: !project?.canCreateTask || taskTitle.trim() === "",
        action: () => {
          setPaletteOpen(false);
          void createTask();
        },
      },
      {
        id: "sources",
        label: "Discover context sources",
        detail: "Inventory high-signal docs for the selected task.",
        disabled: !selectedTask,
        action: () => {
          setPaletteOpen(false);
          if (selectedTask) void discoverSources(selectedTask.id);
        },
      },
      {
        id: "candidates",
        label: "Generate candidates",
        detail: "Run a read-only OpenCode pass and locally verify evidence.",
        disabled: !selectedTask || !canStartTask || !currentSourceInventory,
        action: () => {
          setPaletteOpen(false);
          if (selectedTask && currentSourceInventory) {
            void generateCandidates(
              selectedTask.id,
              currentSourceInventory.inventoryHash,
              currentSourceInventory.previewToken,
            );
          }
        },
      },
      {
        id: "briefing",
        label: "Build task briefing",
        detail: "Only accepted claims and approved task-only context are included.",
        disabled: !selectedTask || !canStartTask,
        action: () => {
          setPaletteOpen(false);
          if (selectedTask) void buildBriefing(selectedTask.id);
        },
      },
      {
        id: "run",
        label: "Start OpenCode",
        detail: "Use the built briefing in the task worktree.",
        disabled: !selectedTask || selectedTask.ctxInit === "pending" || !canStartTask,
        action: () => {
          setPaletteOpen(false);
          if (selectedTask) void runTask(selectedTask.id);
        },
      },
      {
        id: "review",
        label: "Run delivery review",
        detail: "Run checks, collect diff, and compute ctx impacts.",
        disabled: !selectedTask || selectedTask.ctxInit === "pending" || !canReviewTask,
        action: () => {
          setPaletteOpen(false);
          if (selectedTask) void runDeliveryReview(selectedTask.id);
        },
      },
    ],
    [
      buildBriefing,
      chooseProject,
      createTask,
      discoverSources,
      generateCandidates,
      inspectRuntime,
      project?.canCreateTask,
      runTask,
      runDeliveryReview,
      selectedTask,
      currentSourceInventory,
      taskTitle,
    ],
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (paletteOpen && !dialog.open) {
      dialog.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    if (!paletteOpen && dialog.open) dialog.close();
  }, [paletteOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
      if (event.key === "Escape") setPaletteOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const inspection = runtime.inspection ?? emptyInspection;
  const selectedRunEvents = selectedTask
    ? runEvents.filter((event) => event.taskId === selectedTask.id)
    : [];
  const repliedPermissionIds = new Set(
    selectedRunEvents
      .filter((event): event is Extract<TaskRunEvent, { kind: "permission-replied" }> => event.kind === "permission-replied")
      .map((event) => event.requestId),
  );
  const pendingPermissions = selectedRunEvents
    .filter((event): event is Extract<TaskRunEvent, { kind: "permission" }> => event.kind === "permission")
    .filter((event) => !repliedPermissionIds.has(event.request.requestId));
  const deliveryImpactsRevealed = Boolean(deliveryReview?.provisionalDecision);
  const canStopTask = selectedTask
    ? ["running", "needs_permission", "checking", "delivery_review"].includes(selectedTask.status)
    : false;
  const canSendFollowup = selectedTask
    ? ["running", "delivery_review"].includes(selectedTask.status)
    : false;
  const modelsByProvider = groupModelsByProvider(modelCatalog?.models ?? []);

  return (
    <div className="shell">
      <header className="topbar">
        <a className="wordmark" href="#project" aria-label="ctx Desktop project">
          <span className="wordmark-mark" aria-hidden="true" />
          <span>ctx</span>
        </a>
        <button className="cmdk" type="button" onClick={() => setPaletteOpen(true)}>
          <span>Find action</span>
          <kbd>⌘K</kbd>
        </button>
      </header>

      <main className="workspace" id="project">
        <section className="project-pane" aria-labelledby="project-title">
          {project ? (
            <div className="project-heading">
              <div>
                <span className="section-kicker">Current project</span>
                <h1 id="project-title">{project.name}</h1>
                <p>{project.branch ?? "detached"} · {project.head?.slice(0, 8) ?? "no HEAD"} · {project.ctxStatus}</p>
              </div>
              <button
                className="quiet-action"
                type="button"
                onClick={() => void refreshProject()}
                disabled={busyAction === "refresh-project"}
              >
                {busyAction === "refresh-project" ? "Refreshing…" : "Refresh"}
              </button>
            </div>
          ) : null}

          {message ? <p className="notice" role="status">{message}</p> : null}

          {!project ? (
            <div className="empty-frame">
              <div>
                <h1 id="project-title">Open a repository</h1>
                <p>Create a task and let OpenCode work in an isolated worktree.</p>
              </div>
              <button
                className="primary-action"
                type="button"
                onClick={() => void chooseProject()}
                disabled={busyAction === "choose"}
              >
                {busyAction === "choose" ? "Opening…" : "Open repository"}
              </button>
            </div>
          ) : (
            <>
              {!project.canCreateTask ? (
                <section className="project-warning" aria-labelledby="preflight-title">
                  <div>
                    <h2 id="preflight-title">Repository needs attention</h2>
                    <p>{project.ctxSummary}</p>
                  </div>
                  <span className="status-chip blocked">blocked</span>
                </section>
              ) : null}

              <details className="new-task" open={tasks.length === 0}>
                <summary>
                  <span>New task</span>
                  <small>OpenCode · isolated worktree</small>
                </summary>
                <div className="task-composer">
                  <textarea
                    value={taskTitle}
                    onChange={(event) => setTaskTitle(event.target.value)}
                    placeholder="What should OpenCode build?"
                    rows={3}
                    aria-label="Task prompt"
                  />
                  <div className="composer-toolbar">
                    <label className="composer-select">
                      <span>Model</span>
                      <select
                        value={selectedModelKey}
                        onChange={(event) => setSelectedModelKey(event.target.value)}
                        disabled={modelCatalogState === "loading"}
                      >
                        <option value={DEFAULT_MODEL_KEY}>{modelCatalogState === "loading" ? "Loading models…" : "OpenCode default"}</option>
                        {modelsByProvider.map(([providerName, models]) => (
                          <optgroup key={providerName} label={providerName}>
                            {models.map((model) => (
                              <option key={modelKey(model)} value={modelKey(model)}>
                                {model.modelName}{model.status !== "active" ? ` · ${model.status}` : ""}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                    <label className="composer-check">
                      <span>Check</span>
                      <input
                        value={checkCommand}
                        onChange={(event) => setCheckCommand(event.target.value)}
                        placeholder="pnpm run check"
                      />
                    </label>
                    <button
                      className="composer-submit"
                      type="button"
                      aria-label="Create task"
                      onClick={() => void createTask()}
                      disabled={!project?.canCreateTask || taskTitle.trim() === "" || busyAction === "create-task"}
                    >
                      {busyAction === "create-task" ? "…" : "↑"}
                    </button>
                  </div>
                  {modelCatalogState === "error" ? (
                    <p className="composer-hint">Could not load the OpenCode catalog. The OpenCode default will be used.</p>
                  ) : null}
                </div>
              </details>

          <section className="panel task-list" aria-labelledby="tasks-title">
            <div className="panel-head">
              <div>
                <div className="section-kicker">Tasks</div>
                <h2 id="tasks-title">{selectedTask ? selectedTask.title : "Local tasks"}</h2>
              </div>
              {selectedTask ? <span className="status-chip">{selectedTask.status}</span> : null}
            </div>

            {tasks.length > 0 ? (
              <div className="task-layout">
                <div className="task-rows" role="listbox" aria-label="Saved tasks">
                  {tasks.map((task) => (
                    <button
                      key={task.id}
                      className="task-row"
                      type="button"
                      role="option"
                      aria-selected={selectedTask?.id === task.id}
                      onClick={() => setSelectedTaskId(task.id)}
                    >
                      <span>{task.title}</span>
                      <small>{task.status} · {task.branchName}</small>
                    </button>
                  ))}
                </div>

                {selectedTask ? (
                  <div className="task-detail">
                    <dl className="spec-sheet">
                      <div>
                        <dt>Base</dt>
                        <dd>{selectedTask.baseHead.slice(0, 12)}</dd>
                      </div>
                      <div>
                        <dt>Worktree</dt>
                        <dd>{selectedTask.worktreePath}</dd>
                      </div>
                      <div>
                        <dt>ctx init</dt>
                        <dd>{selectedTask.ctxInit}</dd>
                      </div>
                      <div>
                        <dt>Check</dt>
                        <dd>{selectedTask.checkCommand || "Not set"}</dd>
                      </div>
                      <div>
                        <dt>Model</dt>
                        <dd>{selectedTask.model ? `${selectedTask.model.providerId}/${selectedTask.model.modelId}` : "OpenCode default"}</dd>
                      </div>
                    </dl>

                    {selectedTask.ctxInit === "pending" && ctxPreview?.required ? (
                      <div className="ctx-preview">
                        <h3>ctx init preview</h3>
                        <ul>
                          {ctxPreview.files.slice(0, 8).map((file) => (
                            <li key={file.path}>
                              <span>{file.kind}</span>
                              <code>{file.path}</code>
                            </li>
                          ))}
                        </ul>
                        <button
                          className="secondary-action"
                          type="button"
                          onClick={() => void confirmCtxInit(selectedTask.id)}
                          disabled={busyAction === "confirm-ctx"}
                        >
                          {busyAction === "confirm-ctx" ? "Initializing..." : "Initialize ctx in worktree"}
                        </button>
                      </div>
                    ) : null}

                    {selectedTask.ctxInit !== "pending" ? (
                      <div className="context-checkpoint">
                        <div className="checkpoint-head">
                          <div>
                            <div className="section-kicker">Context checkpoint</div>
                            <h3>Cold-start candidates</h3>
                          </div>
                          <span className="status-chip checking">M3</span>
                        </div>

                        <div className="action-row">
                          <button
                            className="secondary-action"
                            type="button"
                            onClick={() => void discoverSources(selectedTask.id)}
                            disabled={busyAction === "discover-sources"}
                          >
                            {busyAction === "discover-sources" ? "Discovering…" : "Discover sources"}
                          </button>
                          <button
                            className="secondary-action"
                            type="button"
                            onClick={() => currentSourceInventory
                              ? void generateCandidates(
                                selectedTask.id,
                                currentSourceInventory.inventoryHash,
                                currentSourceInventory.previewToken,
                              )
                              : undefined}
                            disabled={busyAction === "generate-candidates" || !canStartTask || !currentSourceInventory}
                          >
                            {busyAction === "generate-candidates" ? "Generating…" : "Generate candidates"}
                          </button>
                          <button
                            className="primary-action"
                            type="button"
                            onClick={() => void buildBriefing(selectedTask.id)}
                            disabled={busyAction === "build-briefing" || !canStartTask}
                          >
                            {busyAction === "build-briefing" ? "Building…" : "Build briefing"}
                          </button>
                        </div>

                        {currentSourceInventory ? (
                          <div className="source-stack" aria-label="High-signal sources">
                            <p className="runtime-message">
                              Provider: OpenCode. Candidate generation sends only the exact excerpts shown below.
                            </p>
                            {currentSourceInventory.sources.length === 0 ? (
                              <p className="runtime-message">No high-signal docs found. Zero candidates is allowed.</p>
                            ) : currentSourceInventory.sources.map((source) => (
                              <article className="source-card" key={source.path}>
                                <div>
                                  <span>{source.kind}</span>
                                  <code>{source.path}</code>
                                </div>
                                <p>{source.reason}</p>
                                <pre className="source-card__excerpt">{source.excerpt || "(empty source)"}</pre>
                                <small>
                                  {source.lineCount} lines · {source.sha256.slice(0, 18)}
                                  {source.excerptTruncated ? " · preview truncated" : ""}
                                </small>
                              </article>
                            ))}
                          </div>
                        ) : null}

                        <div className="candidate-stack" aria-label="Candidate decisions">
                          {candidates.length === 0 ? (
                            <p className="runtime-message">
                              No candidates recorded for this task. You can build a zero-context briefing.
                            </p>
                          ) : candidates.map((candidate) => (
                            <article className="candidate-card" key={candidate.id}>
                              <div className="candidate-card__top">
                                <span className={`status-chip ${candidate.decision === "pending" ? "" : "ready"}`}>
                                  {candidate.decision}
                                </span>
                                <small>{candidate.evidence.path}:{candidate.evidence.lineStart}-{candidate.evidence.lineEnd}</small>
                              </div>
                              <h4>{candidate.claim}</h4>
                              {candidate.why ? <p>{candidate.why}</p> : null}
                              <p><span>Risk</span> {candidate.risk}</p>
                              <blockquote>{candidate.evidence.quote}</blockquote>
                              {candidate.decision === "pending" ? (
                                <div className="candidate-actions">
                                  <button
                                    className="secondary-action"
                                    type="button"
                                    onClick={() => void decideCandidate(candidate.id, "protect")}
                                    disabled={busyAction === candidate.id || !canStartTask}
                                  >
                                    Protect & baseline
                                  </button>
                                  <button
                                    className="secondary-action"
                                    type="button"
                                    onClick={() => void decideCandidate(candidate.id, "task")}
                                    disabled={busyAction === candidate.id || !canStartTask}
                                  >
                                    Use for task
                                  </button>
                                  <button
                                    className="secondary-action"
                                    type="button"
                                    onClick={() => void decideCandidate(candidate.id, "ignore")}
                                    disabled={busyAction === candidate.id}
                                  >
                                    Ignore
                                  </button>
                                </div>
                              ) : null}
                            </article>
                          ))}
                        </div>

                        {briefing ? (
                          <div className="briefing-card">
                            <div>
                              <span>{briefing.acceptedClaims.length} accepted</span>
                              <span>{briefing.taskOnlyCandidates.length} task-only</span>
                            </div>
                            <pre>{briefing.prompt}</pre>
                          </div>
                        ) : null}

                        <div className="run-console">
                          <div className="checkpoint-head">
                            <div>
                              <div className="section-kicker">Run</div>
                              <h3>OpenCode session</h3>
                            </div>
                            <span className={`status-chip ${selectedTask.status === "running" ? "ready" : ""}`}>
                              {selectedTask.status}
                            </span>
                          </div>

                          <div className="action-row">
                            <button
                              className="primary-action"
                              type="button"
                              onClick={() => void runTask(selectedTask.id)}
                              disabled={busyAction === "run-task" || !canStartTask}
                            >
                              {busyAction === "run-task" ? "Starting…" : "Start OpenCode"}
                            </button>
                            <button
                              className="secondary-action"
                              type="button"
                              onClick={() => void stopTask(selectedTask.id)}
                              disabled={busyAction === "stop-task" || !canStopTask}
                            >
                              {busyAction === "stop-task" ? "Stopping…" : "Stop"}
                            </button>
                          </div>

                          {pendingPermissions.map((permission) => (
                            <article className="permission-card" key={permission.request.requestId}>
                              <div>
                                <span>{permission.request.action}</span>
                                <code>{permission.request.resources.join(" · ") || "permission requested"}</code>
                              </div>
                              <div className="candidate-actions">
                                <button
                                  className="secondary-action"
                                  type="button"
                                  onClick={() => void respondPermission(permission, "once")}
                                  disabled={busyAction === permission.request.requestId}
                                >
                                  Allow once
                                </button>
                                <button
                                  className="secondary-action"
                                  type="button"
                                  onClick={() => void respondPermission(permission, "reject")}
                                  disabled={busyAction === permission.request.requestId}
                                >
                                  Reject
                                </button>
                              </div>
                            </article>
                          ))}

                          <label className="followup-box">
                            <span>Follow-up</span>
                            <textarea
                              value={followupMessage}
                              onChange={(event) => setFollowupMessage(event.target.value)}
                              placeholder="Send another instruction to the same session"
                            />
                          </label>
                          <button
                            className="secondary-action"
                            type="button"
                            onClick={() => void sendFollowup(selectedTask.id)}
                            disabled={busyAction === "follow-up" || !canSendFollowup || followupMessage.trim() === ""}
                          >
                            {busyAction === "follow-up" ? "Sending…" : "Send follow-up"}
                          </button>

                          <div className="event-feed" aria-label="OpenCode live event feed">
                            {selectedRunEvents.length === 0 ? (
                              <p className="runtime-message">No OpenCode events yet.</p>
                            ) : selectedRunEvents.slice(-18).map((event, index) => (
                              <p key={`${event.kind}-${index}`}>
                                <span>{event.kind}</span>
                                {formatRunEvent(event, deliveryImpactsRevealed)}
                              </p>
                            ))}
                          </div>
                        </div>

                        <div className="delivery-review">
                          <div className="checkpoint-head">
                            <div>
                              <div className="section-kicker">Delivery review</div>
                              <h3>Diff · checks · ctx impact</h3>
                            </div>
                            <span className={`status-chip ${deliveryReview?.canAccept ? "ready" : "blocked"}`}>
                              {deliveryReview?.canAccept ? "clear" : "gated"}
                            </span>
                          </div>

                          <div className="action-row">
                            <button
                              className="secondary-action"
                              type="button"
                              onClick={() => void runDeliveryReview(selectedTask.id)}
                              disabled={busyAction === "delivery-review" || !canReviewTask}
                            >
                              {busyAction === "delivery-review" ? "Reviewing…" : "Run delivery review"}
                            </button>
                            <button
                              className="primary-action"
                              type="button"
                              onClick={() => void acceptDelivery(selectedTask.id)}
                              disabled={busyAction === "accept-delivery" || !canResolveDelivery || !deliveryReview?.canAccept || !deliveryReview?.provisionalDecision}
                            >
                              {busyAction === "accept-delivery" ? "Accepting…" : "Accept delivery"}
                            </button>
                          </div>

                          {canResolveDelivery && deliveryReview && !deliveryReview.provisionalDecision ? (
                            <div className="provisional-card">
                              <p>Before reading ctx impacts, what would you do?</p>
                              <div className="candidate-actions">
                                <button className="secondary-action" type="button" onClick={() => void recordProvisionalDecision(selectedTask.id, "deliver")}>Deliver</button>
                                <button className="secondary-action" type="button" onClick={() => void recordProvisionalDecision(selectedTask.id, "send_back")}>Send back</button>
                                <button className="secondary-action" type="button" onClick={() => void recordProvisionalDecision(selectedTask.id, "unsure")}>Unsure</button>
                              </div>
                            </div>
                          ) : null}

                          {deliveryReview ? (
                            <>
                              {deliveryImpactsRevealed && deliveryReview.acceptBlockers.length > 0 ? (
                                <ul className="blocker-list">
                                  {deliveryReview.acceptBlockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
                                </ul>
                              ) : null}

                              <dl className="spec-sheet">
                                <div>
                                  <dt>Check</dt>
                                  <dd>{deliveryReview.check.command || "No command"} · exit {deliveryReview.check.exitCode}</dd>
                                </div>
                                <div>
                                  <dt>Changed</dt>
                                  <dd>{deliveryReview.changedFiles.length} file(s)</dd>
                                </div>
                                <div>
                                  <dt>Base</dt>
                                  <dd>{deliveryReview.baseHead.slice(0, 12)}</dd>
                                </div>
                              </dl>

                              <div className="changed-files">
                                {deliveryReview.changedFiles.length === 0 ? (
                                  <p className="runtime-message">No changed files relative to task base.</p>
                                ) : deliveryReview.changedFiles.map((file) => (
                                  <p key={`${file.status}-${file.path}`}>
                                    <span>{file.status}</span>
                                    <code>{file.path}</code>
                                    <small>{file.tracked ? "tracked" : "untracked"} · {file.binary ? "binary" : "text"}{file.large ? " · large" : ""}</small>
                                  </p>
                                ))}
                              </div>

                              <pre className="review-output">{deliveryReview.diffStat || "No diff stat."}</pre>
                              <pre className="review-output">{deliveryReview.check.stdout || deliveryReview.check.stderr || "No check output."}</pre>

                              {deliveryImpactsRevealed ? (
                                <>
                                  {deliveryReview.ctxDiagnostics.some((diagnostic) => diagnostic.level === "error") ? (
                                    <div className="impact-stack">
                                      {deliveryReview.ctxDiagnostics
                                        .filter((diagnostic) => diagnostic.level === "error")
                                        .map((diagnostic) => (
                                          <article className="impact-card" key={`${diagnostic.code}-${diagnostic.filePath ?? ""}-${diagnostic.claimId ?? ""}`}>
                                            <div className="candidate-card__top">
                                              <span className="status-chip blocked">ctx error</span>
                                              <small>{diagnostic.code}</small>
                                            </div>
                                            <h4>{diagnostic.message}</h4>
                                            {diagnostic.filePath ? <p><code>{diagnostic.filePath}</code></p> : null}
                                          </article>
                                        ))}
                                    </div>
                                  ) : null}

                                  <div className="impact-stack">
                                    {deliveryReview.impacts.length === 0 ? (
                                      <p className="runtime-message">No ctx impacts.</p>
                                    ) : deliveryReview.impacts.map((impact) => (
                                      <article className="impact-card" key={impact.claimId}>
                                        <div className="candidate-card__top">
                                          <span className={`status-chip ${impact.policy === "blocking" ? "blocked" : "checking"}`}>{impact.policy}</span>
                                          <small>{impact.claimId}</small>
                                        </div>
                                        <h4>{impact.claim ?? "Missing claim"}</h4>
                                        {impact.why ? <p>{impact.why}</p> : null}
                                        <ul>
                                          {impact.causes.map((cause) => (
                                            <li key={`${cause.reason}-${cause.anchor ?? cause.via ?? ""}`}>
                                              {cause.reason}{cause.anchor ? ` · ${cause.anchor}` : ""}{cause.via ? ` · via ${cause.via}` : ""}
                                            </li>
                                          ))}
                                        </ul>
                                      <button
                                        className="secondary-action"
                                        type="button"
                                        onClick={() => void verifyImpact(selectedTask.id, impact.claimId)}
                                        disabled={busyAction === impact.claimId || !canResolveDelivery}
                                      >
                                        Verify after review
                                      </button>
                                      </article>
                                    ))}
                                  </div>
                                </>
                              ) : (
                                <p className="runtime-message">Record a provisional decision to reveal ctx diagnostics and impacts.</p>
                              )}
                            </>
                          ) : (
                            <p className="runtime-message">Run delivery review after OpenCode is idle, or refresh it manually.</p>
                          )}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="runtime-message">Create the first task to begin.</p>
            )}
          </section>
            </>
          )}
        </section>

        <aside className={`runtime-compact ${runtime.status}`} aria-label="OpenCode status">
          <span className="runtime-dot" aria-hidden="true" />
          <span title={runtime.message}>OpenCode {inspection.version ?? inspection.expectedVersion}</span>
          <button
            className="quiet-action"
            type="button"
            onClick={() => void inspectRuntime()}
            disabled={runtime.status === "checking"}
            aria-label="Recheck OpenCode"
          >
            {runtime.status === "checking" ? "…" : "↻"}
          </button>
        </aside>
      </main>

      <dialog
        ref={dialogRef}
        className="command-dialog"
        onCancel={(event) => {
          event.preventDefault();
          setPaletteOpen(false);
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) setPaletteOpen(false);
        }}
      >
        <div className="command-panel">
          <label htmlFor="command-search">Command</label>
          <input
            ref={inputRef}
            id="command-search"
            type="search"
            placeholder="Search actions"
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveCommand((value) => Math.min(value + 1, commands.length - 1));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveCommand((value) => Math.max(value - 1, 0));
              }
              if (event.key === "Enter") {
                event.preventDefault();
                const command = commands[activeCommand];
                if (command && !command.disabled) command.action();
              }
            }}
          />
          <div className="command-list" role="listbox" aria-label="Available commands">
            {commands.map((command, index) => (
              <button
                key={command.id}
                type="button"
                className="command-row"
                role="option"
                aria-selected={activeCommand === index}
                disabled={command.disabled}
                onMouseEnter={() => setActiveCommand(index)}
                onClick={() => {
                  if (!command.disabled) command.action();
                }}
              >
                <span>{command.label}</span>
                <small>{command.detail}</small>
              </button>
            ))}
          </div>
        </div>
      </dialog>
    </div>
  );
}

function modelKey(model: Pick<OpenCodeModelOption, "providerId" | "modelId">): string {
  return `${model.providerId}/${model.modelId}`;
}

function modelRefFromKey(key: string): { providerId: string; modelId: string } | null {
  const separator = key.indexOf("/");
  if (separator < 1 || separator === key.length - 1) return null;
  return { providerId: key.slice(0, separator), modelId: key.slice(separator + 1) };
}

function groupModelsByProvider(models: OpenCodeModelOption[]): Array<[string, OpenCodeModelOption[]]> {
  const groups = new Map<string, OpenCodeModelOption[]>();
  for (const model of models) {
    const group = groups.get(model.providerName) ?? [];
    group.push(model);
    groups.set(model.providerName, group);
  }
  return [...groups.entries()];
}

function formatRunEvent(event: TaskRunEvent, deliveryImpactsRevealed: boolean): string {
  if (event.kind === "status") {
    if (!deliveryImpactsRevealed && event.status === "delivery_review") {
      return "Delivery review is ready. Record a provisional decision to reveal ctx results.";
    }
    return event.message;
  }
  if (event.kind === "text") return event.text;
  if (event.kind === "tool") return `${event.tool} · ${event.status}${event.title ? ` · ${event.title}` : ""}`;
  if (event.kind === "permission") return `${event.request.action} · ${event.request.resources.join(" · ")}`;
  if (event.kind === "permission-replied") return `${event.requestId} · ${event.reply}`;
  if (event.kind === "idle") return `session ${event.sessionId} is idle`;
  if (event.kind === "delivery-review") {
    return deliveryImpactsRevealed
      ? event.review.canAccept ? "delivery review ready" : event.review.acceptBlockers.join(" ")
      : "delivery review captured; provisional decision required";
  }
  return event.message;
}

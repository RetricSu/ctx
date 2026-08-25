import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import type {
  CandidateRecord,
  SourceInventory,
  TaskRunEvent,
  DeliveryReview,
  MemoryInterview,
  OpenCodeModelCatalog,
  OpenCodeModelOption,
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

function taskStatusLabel(status: TaskRecord["status"]): string {
  switch (status) {
    case "context_review": return "setup";
    case "ready_to_run": return "ready";
    case "running": return "working";
    case "needs_permission": return "permission";
    case "needs_attention": return "attention";
    case "checking": return "summarizing";
    case "delivery_review": return "ready";
    case "accepted": return "finished";
    case "abandoned": return "stopped";
  }
}

function projectMemoryLabel(status: ProjectPreflight["ctxStatus"], task?: TaskRecord | null): string {
  if (status === "needs_attention") return "memory needs attention";
  if (task?.ctxInit === "initialized") return "memory active";
  if (status === "uninitialized" || task?.ctxInit === "pending") return "memory optional";
  return "memory active";
}

export function App(): ReactElement {
  const [runtime, setRuntime] = useState<RuntimeState>({
    status: "checking",
    inspection: null,
    message: "Checking OpenCode runtime...",
  });
  const [project, setProject] = useState<ProjectPreflight | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [sourceInventory, setSourceInventory] = useState<SourceInventory | null>(null);
  const [memoryInterview, setMemoryInterview] = useState<MemoryInterview | null>(null);
  const [memoryAnswers, setMemoryAnswers] = useState<Record<string, string>>({});
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryModelKey, setMemoryModelKey] = useState(DEFAULT_MODEL_KEY);
  const [candidates, setCandidates] = useState<CandidateRecord[]>([]);
  const [runEvents, setRunEvents] = useState<TaskRunEvent[]>([]);
  const [deliveryReview, setDeliveryReview] = useState<DeliveryReview | null>(null);
  const [followupMessage, setFollowupMessage] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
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
    try {
      const task = await api.createTask({
        repoId: project.repoId,
        title: taskTitle,
        model: modelRefFromKey(selectedModelKey),
      });
      await refreshTasks();
      setSelectedTaskId(task.id);
      setTaskTitle("");
      setMessage("Task worktree created from the selected HEAD.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [project, refreshTasks, selectedModelKey, taskTitle]);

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

  const openMemoryLearning = useCallback((task: TaskRecord) => {
    setMemoryOpen(true);
    setMemoryInterview(null);
    setMemoryAnswers({});
    setMemoryModelKey(task.model ? modelKey(task.model) : DEFAULT_MODEL_KEY);
    void discoverSources(task.id);
  }, [discoverSources]);

  const startMemoryInterview = useCallback(async (taskId: string, inventoryHash: string, previewToken: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("start-memory-interview");
    setMessage(null);
    try {
      const interview = await api.startMemoryInterview({
        taskId,
        inventoryHash,
        previewToken,
        model: modelRefFromKey(memoryModelKey),
      });
      setMemoryInterview(interview);
      setMemoryAnswers(Object.fromEntries(interview.questions.map((question) => [question.id, ""])));
      setMessage(interview.questions.length > 0
        ? "OpenCode found a few project questions that could improve ctx memory."
        : "OpenCode has enough evidence to suggest project memories without questions.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [memoryModelKey]);

  const completeMemoryInterview = useCallback(async () => {
    const api = window.ctxDesktop;
    if (!api || !memoryInterview) return;
    setBusyAction("complete-memory-interview");
    setMessage(null);
    try {
      const result = await api.completeMemoryInterview({
        taskId: memoryInterview.taskId,
        inventoryHash: memoryInterview.inventoryHash,
        previewToken: memoryInterview.previewToken,
        answers: memoryInterview.questions.map((question) => ({
          questionId: question.id,
          answer: memoryAnswers[question.id] ?? "",
        })),
      });
      await loadCandidates(memoryInterview.taskId);
      setMemoryInterview(null);
      setMemoryAnswers({});
      setMessage(result.candidates.length > 0
        ? `${result.candidates.length} suggested project memories are ready for review.`
        : "No durable project memory was suggested. That is a valid result.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [loadCandidates, memoryAnswers, memoryInterview]);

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
      if (decision === "protect") await refreshTasks();
      setMessage("Candidate decision recorded.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [loadCandidates, refreshTasks, selectedTask]);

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

  const verifyImpact = useCallback(async (taskId: string, claimId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction(claimId);
    setMessage(null);
    try {
      setDeliveryReview(await api.verifyImpactedClaim({ taskId, claimId }));
      await refreshTasks();
      setMessage("ctx memory confirmed against the current project state.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }, [refreshTasks]);

  const finishTask = useCallback(async (taskId: string) => {
    const api = window.ctxDesktop;
    if (!api) return;
    setBusyAction("finish-task");
    setMessage(null);
    try {
      await api.acceptDelivery(taskId);
      await refreshTasks();
      setMessage("Task finished.");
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
  useEffect(() => {
    sourceDiscoveryRequestRef.current += 1;
    setSourceInventory(null);
    setMemoryInterview(null);
    setMemoryAnswers({});
    setMemoryOpen(false);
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
    if (
      !api
      || !selectedTask
      || selectedTask.status !== "delivery_review"
      || deliveryReview?.taskId === selectedTask.id
    ) return;
    let cancelled = false;
    void api.runDeliveryReview(selectedTask.id).then((review) => {
      if (!cancelled) setDeliveryReview(review);
    }).catch((error) => {
      if (!cancelled) setMessage(error instanceof Error ? error.message : String(error));
    });
    return () => { cancelled = true; };
  }, [deliveryReview?.taskId, selectedTask?.id, selectedTask?.status]);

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
        label: selectedTask?.ctxInit === "pending" ? "Let ctx learn this project" : "Improve project memory",
        detail: "Run a bounded project overview, then answer only high-value questions.",
        disabled: !selectedTask || !canStartTask,
        action: () => {
          setPaletteOpen(false);
          if (selectedTask) openMemoryLearning(selectedTask);
        },
      },
      {
        id: "run",
        label: "Start OpenCode",
        detail: "Start the agent with the relevant ctx memory.",
        disabled: !selectedTask || !canStartTask,
        action: () => {
          setPaletteOpen(false);
          if (selectedTask) void runTask(selectedTask.id);
        },
      },
    ],
    [
      chooseProject,
      createTask,
      inspectRuntime,
      openMemoryLearning,
      project?.canCreateTask,
      runTask,
      selectedTask,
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
                <p>{project.branch ?? "detached"} · {project.head?.slice(0, 8) ?? "no HEAD"} · {projectMemoryLabel(project.ctxStatus, selectedTask)}</p>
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
              {selectedTask ? <span className="status-chip">{taskStatusLabel(selectedTask.status)}</span> : null}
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
                      <small>{taskStatusLabel(task.status)} · {task.branchName}</small>
                    </button>
                  ))}
                </div>

                {selectedTask ? (
                  <div className="task-detail">
                    <dl className="spec-sheet">
                      <div>
                        <dt>Memory</dt>
                        <dd>{selectedTask.ctxInit === "pending" ? "Optional" : "Active"}</dd>
                      </div>
                      <div>
                        <dt>Model</dt>
                        <dd>{selectedTask.model ? `${selectedTask.model.providerId}/${selectedTask.model.modelId}` : "OpenCode default"}</dd>
                      </div>
                    </dl>

                    <div className="context-checkpoint">
                      <div className="memory-entry">
                        <div>
                          <div className="section-kicker">Project memory</div>
                          <h3>{selectedTask.ctxInit === "pending" ? "ctx has not learned this project yet" : "Keep project memory useful"}</h3>
                          <p>
                            OpenCode can inspect a shallow, token-limited overview, ask what it cannot infer, then suggest memories for you to review.
                          </p>
                        </div>
                        <button
                          className="quiet-action"
                          type="button"
                          onClick={() => memoryOpen ? setMemoryOpen(false) : openMemoryLearning(selectedTask)}
                          disabled={busyAction === "discover-sources" || !canStartTask}
                          aria-expanded={memoryOpen}
                        >
                          {busyAction === "discover-sources"
                            ? "Scanning…"
                            : selectedTask.ctxInit === "pending"
                              ? "Let ctx learn this project"
                              : "Improve project memory"}
                        </button>
                      </div>

                      {memoryOpen ? (
                        <div className="memory-interview" aria-label="Project memory interview">
                          {!currentSourceInventory ? (
                            <p className="runtime-message">Building a bounded project overview…</p>
                          ) : !memoryInterview ? (
                            <>
                              <div className="memory-scope">
                                <p>
                                  OpenCode will receive {currentSourceInventory.sources.length} bounded document excerpt{currentSourceInventory.sources.length === 1 ? "" : "s"} plus a shallow directory outline. It will not browse the source tree.
                                </p>
                                <details>
                                  <summary>Review exactly what will be sent</summary>
                                  <div className="source-stack" aria-label="High-signal sources">
                                    {currentSourceInventory.overview ? (
                                      <article className="source-card">
                                        <div><span>shallow structure</span></div>
                                        <pre className="source-card__excerpt">
                                          {currentSourceInventory.overview.entries.join("\n") || "(empty project)"}
                                        </pre>
                                        <small>{currentSourceInventory.overview.entries.length} names, file contents not read</small>
                                      </article>
                                    ) : null}
                                    {currentSourceInventory.sources.length === 0 ? (
                                      <p className="runtime-message">No high-signal project documents were found.</p>
                                    ) : currentSourceInventory.sources.map((source) => (
                                      <article className="source-card" key={source.path}>
                                        <div>
                                          <span>{source.kind}</span>
                                          <code>{source.path}</code>
                                        </div>
                                        <pre className="source-card__excerpt">{source.excerpt || "(empty source)"}</pre>
                                        <small>{source.excerpt.length} characters sent{source.excerptTruncated ? " · excerpt capped" : ""}</small>
                                      </article>
                                    ))}
                                  </div>
                                </details>
                              </div>
                              <div className="memory-actions">
                                <label className="composer-select">
                                  <span>Model for project memory</span>
                                  <select
                                    value={memoryModelKey}
                                    onChange={(event) => setMemoryModelKey(event.target.value)}
                                    disabled={modelCatalogState === "loading" || busyAction === "start-memory-interview"}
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
                                <button
                                  className="secondary-action"
                                  type="button"
                                  onClick={() => void startMemoryInterview(
                                    selectedTask.id,
                                    currentSourceInventory.inventoryHash,
                                    currentSourceInventory.previewToken,
                                  )}
                                  disabled={busyAction === "start-memory-interview" || !canStartTask}
                                >
                                  {busyAction === "start-memory-interview" ? "Thinking…" : "Ask what matters"}
                                </button>
                              </div>
                            </>
                          ) : (
                            <div className="memory-questions">
                              {memoryInterview.questions.length === 0 ? (
                                <p>OpenCode found no high-value ambiguity. It can form suggestions from the reviewed evidence.</p>
                              ) : (
                                <>
                                  <p>Answer what you know. Skipping a question is allowed.</p>
                                  {memoryInterview.questions.map((question, index) => (
                                    <label key={question.id}>
                                      <span>{index + 1}. {question.question}</span>
                                      {question.why ? <small>{question.why}</small> : null}
                                      <textarea
                                        value={memoryAnswers[question.id] ?? ""}
                                        onChange={(event) => setMemoryAnswers((current) => ({
                                          ...current,
                                          [question.id]: event.target.value,
                                        }))}
                                        placeholder="Your answer (optional)"
                                        maxLength={4_000}
                                        rows={2}
                                      />
                                    </label>
                                  ))}
                                </>
                              )}
                              <button
                                className="secondary-action"
                                type="button"
                                onClick={() => void completeMemoryInterview()}
                                disabled={busyAction === "complete-memory-interview" || !canStartTask}
                              >
                                {busyAction === "complete-memory-interview" ? "Organizing…" : "Create memory suggestions"}
                              </button>
                            </div>
                          )}
                        </div>
                      ) : null}

                        <div className="candidate-stack" aria-label="Candidate decisions">
                          {candidates.length === 0 ? (
                            <p className="runtime-message">
                              No suggested memory yet. The agent can still start without it.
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
                                    Remember across tasks
                                  </button>
                                  <button
                                    className="secondary-action"
                                    type="button"
                                    onClick={() => void decideCandidate(candidate.id, "task")}
                                    disabled={busyAction === candidate.id || !canStartTask}
                                  >
                                    Use once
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

                        <div className="run-console">
                          <div className="checkpoint-head">
                            <div>
                              <div className="section-kicker">Agent</div>
                              <h3>OpenCode</h3>
                            </div>
                            <span className={`status-chip ${selectedTask.status === "running" ? "ready" : ""}`}>
                              {taskStatusLabel(selectedTask.status)}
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
                                {formatRunEvent(event)}
                              </p>
                            ))}
                          </div>
                        </div>

                        {deliveryReview ? (
                          <div className="task-result">
                            <div className="checkpoint-head">
                              <div>
                                <div className="section-kicker">Result</div>
                                <h3>{deliveryReview.impacts.length > 0 ? "ctx needs a quick look" : "Agent work is ready"}</h3>
                              </div>
                              <span className={`status-chip ${deliveryReview.canAccept ? "ready" : "blocked"}`}>
                                {deliveryReview.canAccept ? "ready" : "attention"}
                              </span>
                            </div>

                            <div className="result-counts" aria-label="Change summary">
                              <span><strong>{deliveryReview.changedFiles.length}</strong> files changed</span>
                              <span><strong>{deliveryReview.impacts.length}</strong> ctx impacts</span>
                            </div>

                            {deliveryReview.ctxDiagnostics.some((diagnostic) => diagnostic.level === "error") ? (
                              <p className="result-warning">ctx found an invalid project-memory record. Ask the agent to fix it before finishing.</p>
                            ) : null}

                            {deliveryReview.impacts.length === 0 ? (
                              <p className="runtime-message">No protected project memory was affected by these changes.</p>
                            ) : (
                              <div className="impact-stack">
                                {deliveryReview.impacts.map((impact) => (
                                  <article className="impact-card" key={impact.claimId}>
                                    <div className="candidate-card__top">
                                      <span className={`status-chip ${impact.policy === "blocking" ? "blocked" : "checking"}`}>{impact.policy}</span>
                                      <small>{impact.claimId}</small>
                                    </div>
                                    <h4>{impact.claim ?? "Missing ctx memory"}</h4>
                                    {impact.why ? <p>{impact.why}</p> : null}
                                    <p>{impact.causes.map((cause) => cause.reason).join(" · ")}</p>
                                    <button
                                      className="secondary-action"
                                      type="button"
                                      onClick={() => void verifyImpact(selectedTask.id, impact.claimId)}
                                      disabled={busyAction === impact.claimId || !canResolveDelivery}
                                    >
                                      Confirm still true
                                    </button>
                                  </article>
                                ))}
                              </div>
                            )}

                            <div className="action-row">
                              <button
                                className="primary-action"
                                type="button"
                                onClick={() => void finishTask(selectedTask.id)}
                                disabled={busyAction === "finish-task" || !canResolveDelivery || !deliveryReview.canAccept}
                              >
                                {busyAction === "finish-task" ? "Finishing…" : "Finish task"}
                              </button>
                              {!deliveryReview.canAccept ? (
                                <span className="runtime-message">Resolve blocking ctx impacts, or send the agent a follow-up.</span>
                              ) : null}
                            </div>
                          </div>
                        ) : selectedTask.status === "checking" || selectedTask.status === "delivery_review" ? (
                          <p className="runtime-message">Summarizing changes and checking ctx…</p>
                        ) : null}
                      </div>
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

function formatRunEvent(event: TaskRunEvent): string {
  if (event.kind === "status") return event.message;
  if (event.kind === "text") return event.text;
  if (event.kind === "tool") return `${event.tool} · ${event.status}${event.title ? ` · ${event.title}` : ""}`;
  if (event.kind === "permission") return `${event.request.action} · ${event.request.resources.join(" · ")}`;
  if (event.kind === "permission-replied") return `${event.requestId} · ${event.reply}`;
  if (event.kind === "idle") return `session ${event.sessionId} is idle`;
  if (event.kind === "delivery-review") return `${event.review.changedFiles.length} file(s) changed · ${event.review.impacts.length} ctx impact(s)`;
  return event.message;
}

import { app, BrowserWindow, Menu, nativeImage, net, powerMonitor, powerSaveBlocker, screen, session, Tray } from "electron";
import path from "node:path";
import { rendererContentSecurityPolicy } from "./content-security-policy.js";
import { DESKTOP_IPC } from "../shared/ipc.js";
import { registerDesktopIpc } from "./ipc.js";
import { RuntimeCandidateGenerator } from "./opencode-candidate-generator.js";
import { ProjectService } from "./project-service.js";
import { RuntimeRegistry } from "./runtime-registry.js";
import { TaskRunService } from "./run-service.js";
import { DesktopStateStore } from "./desktop-state-store.js";
import { AgentService } from "./agent-service.js";
import { TrayBadgeTracker } from "./tray-badge.js";
import { clampTrayHeight, DEFAULT_TRAY_HEIGHT } from "../shared/tray-geometry.js";
import { createSingleFlight } from "../shared/single-flight.js";
import {
  LocalSpeechService,
  KokoroSpeechProvider,
  PocketSpeechProvider,
  SherpaStreamingSpeechProvider,
  TransformersJsSpeechProvider,
  WhisperCppHttpProvider,
} from "./speech-service.js";
import { TerminalService } from "./terminal-service.js";
import { loadConfiguredUsageSecrets, UsageService } from "./usage-service.js";
import { PhoneBridgeService } from "./phone-bridge-service.js";
import { PhoneTunnelService } from "./phone-tunnel-service.js";

let mainWindow: BrowserWindow | null = null;
let unregisterIpc: (() => void) | null = null;
let quitting = false;
let quittingAfterCleanup = false;
let tray: Tray | null = null;
let trayWindow: BrowserWindow | null = null;
let pendingTrayTaskId: string | null = null;
let trayHideTimer: ReturnType<typeof setTimeout> | null = null;
const trayBadgeTracker = new TrayBadgeTracker();
let trayHeight = DEFAULT_TRAY_HEIGHT;
let trayNormalImage: Electron.NativeImage | null = null;
let trayAlertImage: Electron.NativeImage | null = null;
const runtimeRegistry = new RuntimeRegistry();
let projectService: ProjectService | null = null;
let agentService: AgentService | null = null;
let runService: TaskRunService | null = null;
let speechService: LocalSpeechService | null = null;
let terminalService: TerminalService | null = null;
let usageService: UsageService | null = null;
let phoneBridge: PhoneBridgeService | null = null;
let phonePowerSaveBlockerId: number | null = null;

async function createWindow(): Promise<void> {
  const appIconPath = path.join(app.getAppPath(), "desktop", "resources", "ctx-logo.png");
  const theme = projectService ? (await projectService.getAppSettings()).theme : "light";
  mainWindow = new BrowserWindow({
    width: 1138,
    height: 637,
    minWidth: 760,
    minHeight: 560,
    show: false,
    icon: appIconPath,
    // Match the persisted theme before the renderer loads, avoiding a flash
    // while preserving the light default for first launch.
    backgroundColor: theme === "dark" ? "#1c1d1f" : "#ffffff",
    titleBarStyle: "hiddenInset",
    webPreferences: rendererPreferences(),
  });

  const terminalOwnerId = mainWindow.webContents.id;
  mainWindow.webContents.once("destroyed", () => {
    void terminalService?.stopMatching({ webContentsId: terminalOwnerId }).catch(console.error);
  });
  lockRenderer(mainWindow);
  mainWindow.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    mainWindow?.hide();
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());

  await loadRenderer(mainWindow, "index.html");
  flushPendingTrayTask();
}

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  void createWindow();
}

function rendererPreferences() {
  return {
    preload: path.join(import.meta.dirname, "../preload/index.cjs"),
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
  };
}

function lockRenderer(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
}

async function loadRenderer(
  window: BrowserWindow,
  page: "index.html" | "tray.html",
  anchor?: "below" | "above",
): Promise<void> {
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && developmentUrl) {
    if (page === "index.html") {
      await window.loadURL(developmentUrl);
      return;
    }
    const base = developmentUrl.endsWith("/") ? developmentUrl : `${developmentUrl}/`;
    const url = new URL(page, base);
    if (anchor) url.searchParams.set("anchor", anchor);
    await window.loadURL(url.toString());
    return;
  }
  await window.loadFile(
    path.join(import.meta.dirname, "../renderer", page),
    anchor ? { query: { anchor } } : undefined,
  );
}

function cancelTrayHide(): void {
  if (!trayHideTimer) return;
  clearTimeout(trayHideTimer);
  trayHideTimer = null;
}

function hideTrayPreview(): void {
  cancelTrayHide();
  if (trayWindow && !trayWindow.isDestroyed()) trayWindow.hide();
}

/** Which edge of the tray the preview card attaches to, so the shell can sit flush. */
function trayAnchor(): "below" | "above" {
  if (!tray) return "below";
  const trayBounds = tray.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: Math.round(trayBounds.x),
    y: Math.round(trayBounds.y),
  });
  return trayBounds.y <= display.workArea.y + 8 ? "below" : "above";
}

function positionTrayWindow(targetHeight?: number): void {
  if (!tray || !trayWindow || trayWindow.isDestroyed()) return;
  const trayBounds = tray.getBounds();
  const bounds = trayWindow.getBounds();
  const width = bounds.width;
  const height = typeof targetHeight === "number" ? targetHeight : bounds.height;
  const display = screen.getDisplayNearestPoint({
    x: Math.round(trayBounds.x),
    y: Math.round(trayBounds.y),
  });
  const work = display.workArea;
  let x = Math.round(trayBounds.x + trayBounds.width / 2 - width / 2);
  x = Math.min(Math.max(x, work.x + 8), work.x + work.width - width - 8);
  // Sit flush against the tray: the shell drops the attached-side padding so the
  // card reads as a connected dropdown instead of a floating gap.
  const anchor = trayAnchor();
  let y = anchor === "below"
    ? Math.round(trayBounds.y + trayBounds.height)
    : Math.round(trayBounds.y - height);
  y = Math.min(Math.max(y, work.y), work.y + work.height - height);
  trayWindow.setBounds({ x, y, width, height }, false);
}

function updateTrayHeight(requestedHeight: number): number {
  if (!tray) return requestedHeight;
  const trayBounds = tray.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: Math.round(trayBounds.x),
    y: Math.round(trayBounds.y),
  });
  const height = clampTrayHeight(requestedHeight, display.workArea, trayBounds, trayAnchor());
  trayHeight = height;
  if (trayWindow && !trayWindow.isDestroyed()) {
    positionTrayWindow(height);
  }
  return height;
}

async function createTrayWindow(): Promise<BrowserWindow> {
  const window = new BrowserWindow({
    width: 384,
    height: trayHeight,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    ...(process.platform === "darwin" ? { type: "panel" } : {}),
    webPreferences: rendererPreferences(),
  });
  lockRenderer(window);
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Clicking another window or the desktop pulls focus; fold the panel back up
  // after a short grace period so transient focus shifts do not flicker it.
  window.on("blur", () => {
    cancelTrayHide();
    trayHideTimer = setTimeout(() => hideTrayPreview(), 150);
  });
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    hideTrayPreview();
  });
  await loadRenderer(window, "tray.html", trayAnchor());
  return window;
}

async function runTrayBadgeUpdate(): Promise<void> {
  if (!tray || !projectService) return;
  try {
    const tasks = await projectService.listTasks();
    trayBadgeTracker.prune(tasks);
    const hasUnseen = trayBadgeTracker.hasUnseenReminders(tasks);
    if (hasUnseen && trayAlertImage && !trayAlertImage.isEmpty()) {
      tray.setImage(trayAlertImage);
      tray.setToolTip("Ctx (Unread reminders)");
    } else if (trayNormalImage) {
      tray.setImage(trayNormalImage);
      tray.setToolTip("Ctx");
    }
  } catch {
    // Keep tray responsive on inspection error
  }
}

// The badge only depends on the reminder projection of the task list, so a burst
// of run and workflow events must not start one task read per event.
const updateTrayBadge = createSingleFlight(() => runTrayBadgeUpdate());

async function showTrayPreview(): Promise<void> {
  cancelTrayHide();
  if (!trayWindow || trayWindow.isDestroyed()) {
    trayWindow = await createTrayWindow();
  }
  positionTrayWindow();
  trayWindow.show();
  trayWindow.focus();
  if (projectService) {
    void projectService.listTasks().then((tasks) => {
      trayBadgeTracker.markSeen(tasks);
      return updateTrayBadge();
    }).catch(() => undefined);
  }
}

function toggleTrayPreview(): void {
  cancelTrayHide();
  if (trayWindow && !trayWindow.isDestroyed() && trayWindow.isVisible()) {
    hideTrayPreview();
    return;
  }
  void showTrayPreview();
}

function flushPendingTrayTask(): void {
  if (!pendingTrayTaskId || !mainWindow || mainWindow.isDestroyed()) return;
  const taskId = pendingTrayTaskId;
  pendingTrayTaskId = null;
  mainWindow.webContents.send(DESKTOP_IPC.trayTaskOpened, taskId);
}

function focusTaskFromTray(taskId: string | null): void {
  showMainWindow();
  hideTrayPreview();
  if (projectService) {
    void projectService.listTasks().then((tasks) => {
      if (taskId) {
        const task = tasks.find((item) => item.id === taskId);
        if (task) trayBadgeTracker.markTaskSeen(task);
      } else {
        trayBadgeTracker.markSeen(tasks);
      }
      return updateTrayBadge();
    }).catch(() => undefined);
  }
  if (!taskId) return;
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send(DESKTOP_IPC.trayTaskOpened, taskId);
    return;
  }
  pendingTrayTaskId = taskId;
}

app.whenReady().then(async () => {
  void runtimeRegistry.inspectAll().catch(() => {
    console.warn("Runtime inventory preload failed.");
  });
  const appIconPath = path.join(app.getAppPath(), "desktop", "resources", "ctx-logo.png");
  if (process.platform === "darwin") app.dock?.setIcon(appIconPath);
  const developmentRenderer = Boolean(process.env.ELECTRON_RENDERER_URL);
  const contentSecurityPolicy = rendererContentSecurityPolicy(developmentRenderer);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [contentSecurityPolicy],
      },
    });
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, _requestingOrigin, details) => {
    return Boolean(webContents && isTrustedRenderer(webContents.getURL()))
      && (permission === "clipboard-sanitized-write"
        || (permission === "media" && details.mediaType === "audio"));
  });
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const trusted = isTrustedRenderer(webContents.getURL());
    const audioOnly = "mediaTypes" in details
      && Array.isArray(details.mediaTypes)
      && details.mediaTypes.length > 0
      && details.mediaTypes.every((mediaType) => mediaType === "audio");
    callback(trusted && (
      permission === "clipboard-sanitized-write"
      || (permission === "media" && audioOnly)
    ));
  });
  const stateRoot = path.join(app.getPath("userData"), "ctx-desktop-v0");
  const stateStore = new DesktopStateStore({ stateRoot });
  agentService = new AgentService(stateStore);
  projectService = new ProjectService({
    stateRoot,
    withTerminalTeardown: (owner, operation) => terminalService ? terminalService.withTerminalTeardown(owner, operation) : operation(async () => undefined),
    withWorkspaceTeardown: (cwd, remove) => terminalService ? terminalService.withWorkspaceTeardown(cwd, remove) : remove(),
    store: stateStore,
    candidateGenerator: new RuntimeCandidateGenerator((target) => runtimeRegistry.createService(target)),
    mergeAndAcceptScriptPath: app.isPackaged
      ? path.join(process.resourcesPath, "merge-and-accept.sh")
      : path.join(app.getAppPath(), "scripts", "merge-and-accept.sh"),
  });
  await projectService.recoverTransientTasksAfterRestart();
  await projectService.ensureInboxProject();
  const usageCredentialsPath = path.join(app.getPath("userData"), "usage-credentials.json");
  const usageSnapshotPath = path.join(app.getPath("userData"), "usage-snapshot.json");
  const usage = new UsageService({
    credentialsPath: usageCredentialsPath,
    snapshotPath: usageSnapshotPath,
    configuredSecrets: await loadConfiguredUsageSecrets(usageCredentialsPath),
  });
  usageService = usage;
  usage.start();
  runService = new TaskRunService(projectService, runtimeRegistry, agentService, undefined, undefined, {
    usageService: usage,
  });
  await runService.recoverAfterRestart();
  powerMonitor.on("resume", () => { void runService?.wakeManagerFollowups().catch(console.error); });
  const workerSpeechProvider = new TransformersJsSpeechProvider({
    workerPath: path.join(import.meta.dirname, "speech-worker.js"),
    cacheDir: path.join(app.getPath("userData"), "speech-models"),
  });
  const sherpaSpeechProvider = new SherpaStreamingSpeechProvider({
    workerPath: path.join(import.meta.dirname, "speech-worker.js"),
    cacheDir: path.join(app.getPath("userData"), "speech-models"),
  });
  // Default STT streams sherpa-onnx partials with a SenseVoice final pass.
  // CTX_STT_ENDPOINT selects a user-hosted whisper.cpp endpoint instead;
  // CTX_STT_PROVIDER=transformers keeps the legacy Whisper batch provider.
  const transcriptionProvider = process.env.CTX_STT_ENDPOINT
    ? new WhisperCppHttpProvider()
    : process.env.CTX_STT_PROVIDER === "transformers"
      ? workerSpeechProvider
      : sherpaSpeechProvider;
  speechService = new LocalSpeechService(
    transcriptionProvider,
    new KokoroSpeechProvider(workerSpeechProvider),
  );
  const phoneSynthesis = new PocketSpeechProvider(workerSpeechProvider);
  phoneBridge = new PhoneBridgeService({
    tunnelService: new PhoneTunnelService({ provisioningFetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init) }),
    stateRoot,
    iconPath: path.join(app.getAppPath(), "desktop", "resources", "ctx-logo.png"),
    projectService,
    runService,
    speechService,
    phoneSynthesis,
    powerBlocker: {
      acquire: () => {
        if (phonePowerSaveBlockerId === null || !powerSaveBlocker.isStarted(phonePowerSaveBlockerId)) {
          phonePowerSaveBlockerId = powerSaveBlocker.start("prevent-app-suspension");
        }
      },
      release: () => {
        if (phonePowerSaveBlockerId !== null) {
          if (powerSaveBlocker.isStarted(phonePowerSaveBlockerId)) {
            powerSaveBlocker.stop(phonePowerSaveBlockerId);
          }
          phonePowerSaveBlockerId = null;
        }
      },
    },
  });
  await phoneBridge.initialize();
  terminalService = new TerminalService((webContentsId, payload) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.webContents.id === webContentsId && !window.webContents.isDestroyed()) {
        window.webContents.send(DESKTOP_IPC.terminalEvent, payload);
      }
    }
  });
  unregisterIpc = registerDesktopIpc(projectService, agentService, runService, speechService, terminalService, usage, phoneBridge, {
    onOpenTaskFromTray: focusTaskFromTray,
    onSetTrayHeight: updateTrayHeight,
    onRemindersSeen: (taskIds) => {
      if (projectService) {
        void projectService.listTasks().then((tasks) => {
          if (taskIds && taskIds.length > 0) {
            trayBadgeTracker.markTaskIdsSeen(tasks, taskIds);
          } else {
            trayBadgeTracker.markSeen(tasks);
          }
          return updateTrayBadge();
        }).catch(() => undefined);
      }
    },
  });
  await createWindow();

  const trayIconPath = path.join(app.getAppPath(), "desktop", "resources", "tray.png");
  const trayAlertIconPath = path.join(app.getAppPath(), "desktop", "resources", "tray-alert.png");
  const trayImage = nativeImage.createFromPath(trayIconPath).resize({ width: 18, height: 18 });
  trayNormalImage = trayImage;
  trayAlertImage = nativeImage.createFromPath(trayAlertIconPath).resize({ width: 18, height: 18 });
  tray = new Tray(trayImage);
  tray.setToolTip("Ctx");
  const trayMenu = Menu.buildFromTemplate([
    { label: "Show Ctx", click: () => showMainWindow() },
    { type: "separator" },
    { label: "Quit Ctx", click: () => {
      quitting = true;
      app.quit();
    } },
  ]);
  tray.on("right-click", () => tray?.popUpContextMenu(trayMenu));
  tray.on("click", () => toggleTrayPreview());
  void updateTrayBadge();

  runService.subscribe((event) => {
    if (event.kind === "status") void updateTrayBadge();
  });
  runService.subscribeWorkflow(() => { void updateTrayBadge(); });

  app.on("activate", () => showMainWindow());
});

app.on("window-all-closed", () => {
  // Close-to-tray: the window may be hidden or destroyed, but the process and its
  // background services (run/runtime/speech/terminal) stay alive on every platform.
  // Only explicit quit paths (tray Quit, Cmd+Q, Dock Quit) exit the app.
});

app.on("before-quit", (event) => {
  quitting = true;
  usageService?.stop();
  if (quittingAfterCleanup) return;
  event.preventDefault();
  quittingAfterCleanup = true;
  void Promise.allSettled([
    runService?.shutdown() ?? Promise.resolve(),
    runtimeRegistry.shutdown(),
    speechService?.stop() ?? Promise.resolve(),
    phoneBridge?.stop() ?? Promise.resolve(),
    terminalService?.stopAll() ?? Promise.resolve(),
  ]).finally(() => app.quit());
});

app.on("will-quit", () => {
  usageService?.stop();
  unregisterIpc?.();
  unregisterIpc = null;
});

function isTrustedRenderer(value: string): boolean {
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && developmentUrl) {
    try {
      return new URL(value).origin === new URL(developmentUrl).origin;
    } catch {
      return false;
    }
  }
  try {
    return new URL(value).protocol === "file:";
  } catch {
    return false;
  }
}

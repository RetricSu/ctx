import { app, BrowserWindow, Menu, nativeImage, session, Tray } from "electron";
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
import {
  LocalSpeechService,
  KokoroSpeechProvider,
  SherpaStreamingSpeechProvider,
  TransformersJsSpeechProvider,
  WhisperCppHttpProvider,
} from "./speech-service.js";
import { TerminalService } from "./terminal-service.js";
import { loadConfiguredUsageSecrets, UsageService } from "./usage-service.js";

let mainWindow: BrowserWindow | null = null;
let unregisterIpc: (() => void) | null = null;
let quitting = false;
let quittingAfterCleanup = false;
let tray: Tray | null = null;
const runtimeRegistry = new RuntimeRegistry();
let projectService: ProjectService | null = null;
let agentService: AgentService | null = null;
let runService: TaskRunService | null = null;
let speechService: LocalSpeechService | null = null;
let terminalService: TerminalService | null = null;
let usageService: UsageService | null = null;

async function createWindow(): Promise<void> {
  const appIconPath = path.join(app.getAppPath(), "desktop", "resources", "ctx-logo.png");
  mainWindow = new BrowserWindow({
    width: 1138,
    height: 637,
    minWidth: 760,
    minHeight: 560,
    show: false,
    icon: appIconPath,
    backgroundColor: "#ffffff",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    mainWindow?.hide();
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());

  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && developmentUrl) {
    await mainWindow.loadURL(developmentUrl);
  } else {
    await mainWindow.loadFile(path.join(import.meta.dirname, "../renderer/index.html"));
  }
}

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else {
    void createWindow();
  }
}

app.whenReady().then(async () => {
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
    store: stateStore,
    candidateGenerator: new RuntimeCandidateGenerator((target) => runtimeRegistry.createService(target)),
  });
  await projectService.recoverTransientTasksAfterRestart();
  await projectService.ensureInboxProject();
  const usageCredentialsPath = path.join(app.getPath("userData"), "usage-credentials.json");
  const usage = new UsageService({
    credentialsPath: usageCredentialsPath,
    configuredSecrets: await loadConfiguredUsageSecrets(usageCredentialsPath),
  });
  usageService = usage;
  runService = new TaskRunService(projectService, runtimeRegistry, agentService, undefined, undefined, {
    usageService: usage,
  });
  await runService.recoverAfterRestart();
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
  terminalService = new TerminalService((webContentsId, payload) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.webContents.id === webContentsId && !window.webContents.isDestroyed()) {
        window.webContents.send(DESKTOP_IPC.terminalEvent, payload);
      }
    }
  });
  unregisterIpc = registerDesktopIpc(projectService, agentService, runService, speechService, terminalService, usage);
  await createWindow();

  const trayImage = nativeImage.createFromPath(appIconPath).resize({ width: 18, height: 18 });
  tray = new Tray(trayImage);
  tray.setToolTip("Ctx");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Show Ctx", click: () => showMainWindow() },
    { type: "separator" },
    { label: "Quit Ctx", click: () => {
      quitting = true;
      app.quit();
    } },
  ]));
  tray.on("click", () => showMainWindow());

  app.on("activate", () => showMainWindow());
});

app.on("window-all-closed", () => {
  // Close-to-tray: the window may be hidden or destroyed, but the process and its
  // background services (run/runtime/speech/terminal) stay alive on every platform.
  // Only explicit quit paths (tray Quit, Cmd+Q, Dock Quit) exit the app.
});

app.on("before-quit", (event) => {
  quitting = true;
  if (quittingAfterCleanup) return;
  event.preventDefault();
  quittingAfterCleanup = true;
  void Promise.allSettled([
    runService?.shutdown() ?? Promise.resolve(),
    runtimeRegistry.shutdown(),
    speechService?.stop() ?? Promise.resolve(),
    terminalService?.stopAll() ?? Promise.resolve(),
  ]).finally(() => app.quit());
});

app.on("will-quit", () => {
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

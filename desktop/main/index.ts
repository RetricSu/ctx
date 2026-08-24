import { app, BrowserWindow, session } from "electron";
import path from "node:path";
import { rendererContentSecurityPolicy } from "./content-security-policy.js";
import { registerDesktopIpc } from "./ipc.js";
import { OpenCodeCandidateGenerator } from "./opencode-candidate-generator.js";
import { OpenCodeServiceSupervisor } from "./opencode-service-supervisor.js";
import { ProjectService } from "./project-service.js";
import { TaskRunService } from "./run-service.js";

let mainWindow: BrowserWindow | null = null;
let unregisterIpc: (() => void) | null = null;
let quittingAfterCleanup = false;
const openCodeSupervisor = new OpenCodeServiceSupervisor();
let projectService: ProjectService | null = null;
let runService: TaskRunService | null = null;

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 320,
    minHeight: 560,
    show: false,
    backgroundColor: "#f8f9fc",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.once("ready-to-show", () => mainWindow?.show());

  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && developmentUrl) {
    await mainWindow.loadURL(developmentUrl);
  } else {
    await mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

app.whenReady().then(async () => {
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
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  projectService = new ProjectService({
    stateRoot: path.join(app.getPath("userData"), "ctx-desktop-v0"),
    candidateGenerator: new OpenCodeCandidateGenerator(() => openCodeSupervisor.createService()),
  });
  await projectService.recoverTransientTasksAfterRestart();
  runService = new TaskRunService(projectService, () => openCodeSupervisor.createService());
  unregisterIpc = registerDesktopIpc(projectService, runService);
  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
    return;
  }
  void Promise.allSettled([
    runService?.shutdown() ?? Promise.resolve(),
    openCodeSupervisor.stopAll(),
  ]);
});

app.on("before-quit", (event) => {
  if (quittingAfterCleanup) return;
  event.preventDefault();
  quittingAfterCleanup = true;
  void Promise.allSettled([
    runService?.shutdown() ?? Promise.resolve(),
    openCodeSupervisor.shutdown(),
  ]).finally(() => app.quit());
});

app.on("will-quit", () => {
  unregisterIpc?.();
  unregisterIpc = null;
});

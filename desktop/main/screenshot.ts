/**
 * Screenshot capture backend for the `screenshot` Agent tool.
 *
 * Pure helpers (rect parsing, scaling, window matching, list picking) are
 * exported for unit tests. Electron is imported lazily inside capture/list so
 * this module stays loadable under plain Node (tsx tests), where the
 * `electron` package resolves to the binary-path stub instead of the main API.
 */

export type ScreenshotTarget = "display" | "app-window" | "ctx-window" | "list";

export interface ScreenshotRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenshotInput {
  target: ScreenshotTarget;
  /** Window name substring for target "app-window". */
  app: string | null;
  /** 0-based display index; null means the primary display. */
  display: number | null;
  /** Optional crop in captured image pixels, applied before downscaling. */
  rect: ScreenshotRect | null;
  /** Downscale so width ≤ maxWidth pixels; 0 keeps original resolution. */
  maxWidth: number;
}

export interface CapturedScreenshot {
  png: Buffer;
  width: number;
  height: number;
  /** Human/agent-readable description of what was captured. */
  sourceLabel: string;
}

export interface ScreenshotBackend {
  capture(input: ScreenshotInput): Promise<CapturedScreenshot>;
  /** Enumerate capturable displays and windows as compact text. */
  list(): Promise<string>;
}

export const DEFAULT_SCREENSHOT_MAX_WIDTH = 1600;
/** Thumbnail request size for window captures; macOS downscales to fit. */
const WINDOW_CAPTURE_SIZE = { width: 3840, height: 2160 };
const LIST_WINDOW_LIMIT = 60;

export function parseRectText(text: string): ScreenshotRect {
  const parts = text.split(",").map((part) => part.trim());
  if (parts.length !== 4 || parts.some((part) => !/^-?\d+$/.test(part))) {
    throw new Error('rect must be "x,y,width,height" in captured image pixels, e.g. "0,0,1200,800".');
  }
  const [x = 0, y = 0, width = 0, height = 0] = parts.map(Number);
  if (x < 0 || y < 0) throw new Error("rect x and y must be >= 0.");
  if (width <= 0 || height <= 0) throw new Error("rect width and height must be > 0.");
  return { x, y, width, height };
}

/** Intersect a crop rect with the image bounds; returns null when nothing overlaps. */
export function clampRect(rect: ScreenshotRect, imageWidth: number, imageHeight: number): ScreenshotRect | null {
  const x = Math.min(rect.x, imageWidth);
  const y = Math.min(rect.y, imageHeight);
  const width = Math.min(rect.width, imageWidth - x);
  const height = Math.min(rect.height, imageHeight - y);
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

export function fitWithinMaxWidth(width: number, height: number, maxWidth: number): { width: number; height: number } {
  if (maxWidth <= 0 || width <= maxWidth) return { width, height };
  const scale = maxWidth / width;
  return { width: maxWidth, height: Math.max(1, Math.round(height * scale)) };
}

/** Case-insensitive substring match; shortest match wins so "Safari" prefers "Safari" over "Safari — …". */
export function matchWindowName(names: string[], query: string): string {
  const needle = query.trim().toLowerCase();
  if (!needle) throw new Error('app is required for target "app-window".');
  const matches = names
    .filter((name) => name.toLowerCase().includes(needle))
    .sort((a, b) => a.length - b.length || a.localeCompare(b));
  if (matches.length === 0) {
    const available = names.slice(0, 20).map((name) => `"${name}"`).join(", ") || "(none)";
    throw new Error(`No capturable window matches "${query}". Available windows: ${available}`);
  }
  return matches[0] as string;
}

export function pickFromList<T>(items: T[], index: number | null, what: string, fallbackIndex = 0): { item: T; index: number } {
  if (items.length === 0) throw new Error(`No ${what} is available to capture.`);
  const picked = index ?? fallbackIndex;
  if (!Number.isInteger(picked) || picked < 0 || picked >= items.length) {
    throw new Error(`${what} index ${index} is out of range (0-${items.length - 1}). Use target "list" to see what exists.`);
  }
  return { item: items[picked] as T, index: picked };
}

type ElectronMain = typeof import("electron");

async function loadElectron(): Promise<ElectronMain> {
  const electron = await import("electron");
  if (!electron.desktopCapturer || !electron.screen) {
    throw new Error("Screenshots are only available inside the running ctx Desktop app.");
  }
  return electron;
}

function assertScreenAccess(electron: ElectronMain): void {
  if (process.platform !== "darwin" || !electron.systemPreferences?.getMediaAccessStatus) return;
  const status = electron.systemPreferences.getMediaAccessStatus("screen");
  if (status === "denied" || status === "restricted") {
    throw new Error(
      "macOS Screen Recording permission is denied for ctx Desktop. "
      + "Grant it in System Settings → Privacy & Security → Screen Recording, restart ctx, then retry.",
    );
  }
}

export async function captureScreenshot(input: ScreenshotInput): Promise<CapturedScreenshot> {
  const electron = await loadElectron();
  let image: Electron.NativeImage;
  let sourceLabel: string;

  if (input.target === "ctx-window") {
    const window = electron.BrowserWindow.getFocusedWindow() ?? electron.BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error("No ctx Desktop window is open to capture.");
    image = await window.webContents.capturePage();
    sourceLabel = "ctx window";
  } else if (input.target === "display") {
    assertScreenAccess(electron);
    const displays = electron.screen.getAllDisplays();
    const primaryIndex = Math.max(0, displays.findIndex((display) => display.id === electron.screen.getPrimaryDisplay().id));
    const { item: display, index } = pickFromList(displays, input.display, "display", primaryIndex);
    const pixelWidth = Math.max(1, Math.round(display.size.width * display.scaleFactor));
    const pixelHeight = Math.max(1, Math.round(display.size.height * display.scaleFactor));
    const sources = await electron.desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: pixelWidth, height: pixelHeight },
    });
    const source = sources.find((candidate) => candidate.display_id === String(display.id)) ?? sources[index];
    if (!source) throw new Error("No screen source is available for that display.");
    image = source.thumbnail;
    sourceLabel = `display ${index} (${display.size.width}×${display.size.height}@${display.scaleFactor}x)`;
  } else if (input.target === "app-window") {
    assertScreenAccess(electron);
    const sources = await electron.desktopCapturer.getSources({ types: ["window"], thumbnailSize: WINDOW_CAPTURE_SIZE });
    const name = matchWindowName(sources.map((source) => source.name), input.app ?? "");
    const source = sources.find((candidate) => candidate.name === name);
    if (!source) throw new Error(`Window "${name}" disappeared before it could be captured.`);
    image = source.thumbnail;
    sourceLabel = `window "${name}"`;
  } else {
    throw new Error(`Unsupported screenshot target: ${input.target}.`);
  }

  if (!image || image.isEmpty()) {
    throw new Error(
      "Screenshot capture returned an empty image. On macOS, grant ctx Desktop Screen Recording permission, restart ctx, then retry.",
    );
  }

  if (input.rect) {
    const bounds = image.getSize();
    const rect = clampRect(input.rect, bounds.width, bounds.height);
    if (!rect) throw new Error(`rect ${input.rect.x},${input.rect.y},${input.rect.width},${input.rect.height} does not overlap the ${bounds.width}×${bounds.height} capture.`);
    image = image.crop(rect);
  }

  const before = image.getSize();
  if (fitWithinMaxWidth(before.width, before.height, input.maxWidth).width !== before.width) {
    image = image.resize({ width: input.maxWidth });
  }

  const size = image.getSize();
  const png = image.toPNG();
  if (png.byteLength === 0) throw new Error("Screenshot encoding produced an empty PNG.");
  return { png, width: size.width, height: size.height, sourceLabel };
}

export async function listCaptureTargets(): Promise<string> {
  const electron = await loadElectron();
  const lines: string[] = [];
  const displays = electron.screen.getAllDisplays();
  const primaryId = electron.screen.getPrimaryDisplay().id;
  lines.push(`displays (${displays.length}):`);
  displays.forEach((display, index) => {
    lines.push(`- ${index}: ${display.size.width}×${display.size.height} @${display.scaleFactor}x${display.id === primaryId ? " (primary)" : ""}`);
  });
  const windows = await electron.desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 64, height: 64 } });
  lines.push(`windows (${windows.length}):`);
  for (const source of windows.slice(0, LIST_WINDOW_LIMIT)) lines.push(`- ${source.name}`);
  if (windows.length > LIST_WINDOW_LIMIT) lines.push(`- … ${windows.length - LIST_WINDOW_LIMIT} more`);
  return lines.join("\n");
}

export const electronScreenshotBackend: ScreenshotBackend = {
  capture: captureScreenshot,
  list: listCaptureTargets,
};

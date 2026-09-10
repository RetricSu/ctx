export const DEFAULT_TRAY_HEIGHT = 508;
export const MIN_TRAY_HEIGHT = 280;
export const TRAY_HEIGHT_KEY = "ctx-desktop:tray:height";

/**
 * Clamp requested tray height between MIN_TRAY_HEIGHT and available screen workArea,
 * keeping the popover flush with the tray and inside visible display bounds.
 */
export function clampTrayHeight(
  requestedHeight: number,
  workArea: { y: number; height: number },
  trayBounds: { y: number; height: number },
  anchor: "below" | "above",
): number {
  if (!Number.isFinite(requestedHeight)) return DEFAULT_TRAY_HEIGHT;
  const maxAvailable = anchor === "below"
    ? (workArea.y + workArea.height) - (trayBounds.y + trayBounds.height) - 8
    : trayBounds.y - workArea.y - 8;
  const maxHeight = Math.max(MIN_TRAY_HEIGHT, Math.round(maxAvailable));
  return Math.min(Math.max(MIN_TRAY_HEIGHT, Math.round(requestedHeight)), maxHeight);
}

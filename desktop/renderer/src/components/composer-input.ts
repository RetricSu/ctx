// Shared input mechanics for the main Composer and the floor DeskComposer:
// paste/drop file extraction and the auto-growing textarea height. Both
// composers own their own textarea refs and IME bookkeeping, but the raw
// data-transfer and height math is identical, so it lives here once.

export const COMPOSER_TEXTAREA_MIN_PX = 56;
export const COMPOSER_TEXTAREA_MAX_PX = 160;

/** Grow the textarea to fit its content, clamped to the composer range. */
export function syncTextareaHeight(
  node: HTMLTextAreaElement,
  minPx = COMPOSER_TEXTAREA_MIN_PX,
  maxPx = COMPOSER_TEXTAREA_MAX_PX,
): void {
  node.style.height = "0px";
  node.style.height = `${Math.min(Math.max(node.scrollHeight, minPx), maxPx)}px`;
}

export function dataTransferHasFiles(data: DataTransfer | null): boolean {
  if (!data) return false;
  return Array.from(data.types).includes("Files");
}

export function filesFromDataTransfer(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.items.length > 0) {
    return Array.from(data.items).flatMap((item) => {
      if (item.kind !== "file") return [];
      const entry = webkitEntry(item);
      if (entry?.isDirectory) return [];
      const file = item.getAsFile();
      return file ? [file] : [];
    });
  }
  return Array.from(data.files);
}

function webkitEntry(item: DataTransferItem): { isDirectory: boolean } | null {
  if (!("webkitGetAsEntry" in item) || typeof item.webkitGetAsEntry !== "function") return null;
  return item.webkitGetAsEntry();
}

import { useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from "react";

// The Manager desk panel floats over the floor and hinges on the strip. This
// thin wrapper owns the draggable top edge: pointer-captured like the terminal
// resize, clamped so a few messages stay visible without swallowing the floor,
// and the chosen height is remembered globally for the next open.

const DESK_PANEL_HEIGHT_KEY = "ctx-desktop:desk-panel-height-pct";
const MIN_PCT = 24;
const MAX_PCT = 70;
// The panel may rise to the anchor, but never cover the whole floor: this much
// of the workspace stays visible below the panel's top edge.
const FLOOR_MARGIN_PCT = 12;

interface DeskPanelProps {
  id?: string;
  children: ReactNode;
}

function clampPct(value: number, maxPct: number): number {
  return Math.min(maxPct, Math.max(MIN_PCT, value));
}

function readStoredPct(): number | null {
  try {
    const raw = window.localStorage.getItem(DESK_PANEL_HEIGHT_KEY);
    if (raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampPct(parsed, MAX_PCT) : null;
  } catch {
    // Storage can be unavailable (private mode, full disk) — fall back to the CSS default.
    return null;
  }
}

// The panel measures itself against the named size container (.workspace-main
// in the app, .floor-dispatch in fixtures), never against the dock's height.
function sizeContainerOf(element: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = element.parentElement;
  while (node) {
    if (getComputedStyle(node).containerType === "size") return node;
    node = node.parentElement;
  }
  return null;
}

export function DeskPanel(props: DeskPanelProps): ReactElement {
  const panelRef = useRef<HTMLDivElement>(null);
  const [heightPct, setHeightPct] = useState<number | null>(readStoredPct);
  const livePctRef = useRef<number | null>(heightPct);
  const movedRef = useRef(false);
  const [resizing, setResizing] = useState(false);

  const applyHeight = (value: number | null) => {
    livePctRef.current = value;
    setHeightPct(value);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const panel = panelRef.current;
    const container = panel ? sizeContainerOf(panel) : null;
    if (!panel || !container) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const containerRect = container.getBoundingClientRect();
    const containerHeight = containerRect.height;
    const startPct = panel.getBoundingClientRect().height / containerHeight * 100;
    // The panel can rise to the anchor but must keep the floor margin visible.
    const anchorTop = panel.parentElement?.getBoundingClientRect().top ?? containerRect.top;
    const maxPct = Math.max(MIN_PCT + 1, Math.min(MAX_PCT, (anchorTop - containerRect.top) / containerHeight * 100 - FLOOR_MARGIN_PCT));
    movedRef.current = false;
    setResizing(true);
    const onMove = (move: PointerEvent) => {
      movedRef.current = true;
      const next = clampPct(startPct + (startY - move.clientY) / containerHeight * 100, maxPct);
      applyHeight(Math.round(next * 10) / 10);
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      setResizing(false);
      const final = livePctRef.current;
      // Only a real drag (not a click on the edge) commits the height.
      if (movedRef.current && final !== null) {
        try {
          window.localStorage.setItem(DESK_PANEL_HEIGHT_KEY, String(final));
        } catch {
          // Storage can be unavailable — the session keeps the dragged height anyway.
        }
      }
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  return (
    <div
      id={props.id}
      className={`desk-panel${resizing ? " is-resizing" : ""}`}
      ref={panelRef}
      style={heightPct !== null ? { height: `${heightPct}cqh` } : undefined}
    >
      <div
        className="desk-panel-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize Manager panel"
        onPointerDown={onPointerDown}
      />
      {props.children}
    </div>
  );
}

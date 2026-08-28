import { useEffect } from "react";
import type { RefObject } from "react";

/** Adds popover-style dismissal behavior to menu-like <details> elements. */
export function useDismissibleDetails(...refs: Array<RefObject<HTMLDetailsElement | null>>): void {
  useEffect(() => {
    const closeOutside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return;
      for (const ref of refs) {
        const details = ref.current;
        if (details?.open && !details.contains(target)) details.open = false;
      }
    };

    const onPointerDown = (event: PointerEvent) => closeOutside(event.target);
    const onFocusIn = (event: FocusEvent) => closeOutside(event.target);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      const activeElement = document.activeElement;
      let returnFocusTo: HTMLElement | null = null;
      let closed = false;

      for (const ref of refs) {
        const details = ref.current;
        if (!details?.open) continue;
        if (!returnFocusTo && activeElement && details.contains(activeElement)) {
          returnFocusTo = details.querySelector<HTMLElement>(":scope > summary");
        }
        details.open = false;
        closed = true;
      }

      if (!closed) return;
      event.preventDefault();
      returnFocusTo?.focus();
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, refs);
}

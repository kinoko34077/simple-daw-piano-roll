import { useEffect, useEffectEvent, useRef, useState, type PointerEvent, type MouseEvent, type KeyboardEvent } from "react";

type Options = {
  key: "cent" | "snap";
  enabled?: boolean;
  onCommit: (value: number) => void;
  onOpen?: (button: HTMLButtonElement) => void;
  onStart?: () => void;
  onHighlight?: (value: number) => void;
  onEnd?: () => void;
};
type Mode = "closed" | "press" | "click";

// Both music selectors have the same pointer and keyboard lifecycle.
// The consumer owns the values, audio preview and popup placement.
export function usePressList({key, enabled = true, onCommit, onOpen, onStart, onHighlight, onEnd}: Options) {
  const [mode, setMode] = useState<Mode>("closed");
  const [highlight, setHighlight] = useState<number | null>(null);
  const hi = useRef<number | null>(null);
  const pointer = useRef<number | null>(null);
  const suppressClick = useRef(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);

  function valueAt(x: number, y: number): number | null {
    const pop = popupRef.current;
    if (!pop) return null;
    for (const el of Array.from(pop.querySelectorAll<HTMLElement>(`[data-${key}]`))) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const v = Number(el.dataset[key]);
        return Number.isFinite(v) ? v : null;
      }
    }
    return null;
  }
  function update(value: number | null) {
    hi.current = value;
    setHighlight(value);
  }
  function close(restoreFocus = false) {
    setMode("closed");
    update(null);
    if (pointer.current !== null) {
      pointer.current = null;
      suppressClick.current = Date.now();
      onEnd?.();
    }
    if (restoreFocus) buttonRef.current?.focus();
  }
  function choose(value: number) {
    if (mode !== "click") return;
    onCommit(value);
    close(true);
  }
  useEffect(() => {
    if (mode === "click") popupRef.current?.querySelector<HTMLElement>('[aria-selected="true"],[role="option"]')?.focus();
  }, [mode]);
  useEffect(() => {
    if (!enabled && mode !== "closed") close();
  }, [enabled, mode]);
  // Pointer capture is not guaranteed across window/tab departure.
  // Normal completion clears the owner before the window fallback runs.
  const abandon = useEffectEvent((id?: number) => {
    if (id === undefined ? mode !== "closed" || pointer.current !== null : pointer.current === id) close();
  });
  useEffect(() => {
    const cancelPointer = (e: globalThis.PointerEvent) => abandon(e.pointerId);
    const cancelAll = () => abandon();
    const hide = () => { if (document.visibilityState === "hidden") cancelAll(); };
    window.addEventListener("pointerup", cancelPointer);
    window.addEventListener("pointercancel", cancelPointer);
    window.addEventListener("lostpointercapture", cancelPointer);
    window.addEventListener("blur", cancelAll);
    window.addEventListener("pagehide", cancelAll);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("pointerup", cancelPointer);
      window.removeEventListener("pointercancel", cancelPointer);
      window.removeEventListener("lostpointercapture", cancelPointer);
      window.removeEventListener("blur", cancelAll);
      window.removeEventListener("pagehide", cancelAll);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  function end(e: PointerEvent<HTMLButtonElement>) {
    if (pointer.current !== e.pointerId) return;
    const value = e.type === "pointerup" ? valueAt(e.clientX, e.clientY) : null;
    close();
    if (value !== null) onCommit(value);
  }
  const trigger = {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (!enabled || pointer.current !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
      pointer.current = e.pointerId;
      onOpen?.(e.currentTarget);
      setMode("press");
      update(valueAt(e.clientX, e.clientY));
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
      onStart?.();
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      if (pointer.current !== e.pointerId) return;
      const value = valueAt(e.clientX, e.clientY);
      if (value !== hi.current) {
        update(value);
        if (value !== null) onHighlight?.(value);
      }
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onClick: (e: MouseEvent<HTMLButtonElement>) => {
      if (!enabled) return;
      if (e.detail !== 0 && Date.now() - suppressClick.current < 600) {
        suppressClick.current = 0;
        return;
      }
      if (mode === "click") close();
      else {
        onOpen?.(e.currentTarget);
        setMode("click");
        update(null);
      }
    },
  };
  function keys(e: KeyboardEvent<HTMLElement>, columns: number) {
    const offsets: Record<string, number> = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns};
    const delta = offsets[e.key];
    if (delta === undefined) return;
    const options = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'));
    const i = options.indexOf(document.activeElement as HTMLElement);
    if (i >= 0 && options.length) {
      e.preventDefault();
      options[(i + delta + options.length) % options.length]?.focus();
    }
  }
  return { open: mode !== "closed", clickable: mode === "click", highlight, buttonRef, popupRef, trigger, choose, close, keys };
}

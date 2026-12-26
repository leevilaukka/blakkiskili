// `use:hold={open}`: holding an element still (a finger or pen for HOLD_MS, the browser's own long
// press, or a right click) calls `open`, as a phone's own lists open a menu. The tap that ends the
// hold presses nothing. A move (a scroll) cancels it. Give the element `select-none` and
// `[-webkit-touch-callout:none]` so iOS shows no text selection or callout meanwhile.
// #lib/components/ui/SwipeRow.svelte has the same built in, as its swipes share the pointer.

import { haptic } from "../app/miniapp.ts";

export const HOLD_MS = 480;
const SLOP = 10;

export function hold(node: HTMLElement, open: (() => void) | null) {
  let callback = open;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start: { x: number; y: number; id: number } | null = null;
  let fired = false;

  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    start = null;
  };
  const fire = () => {
    stop();
    if (!callback || fired) return;
    fired = true;
    haptic("light");
    callback();
  };
  const down = (e: PointerEvent) => {
    fired = false;
    stop();
    if (!callback || e.pointerType === "mouse" || !e.isPrimary) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    timer = setTimeout(fire, HOLD_MS);
  };
  const move = (e: PointerEvent) => {
    if (start && e.pointerId === start.id && Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP) stop();
  };
  const menu = (e: MouseEvent) => {
    if (!callback) return;
    e.preventDefault(); // ours instead of the browser's
    fire();
  };
  // the click the lifted finger makes after the menu opened
  const click = (e: MouseEvent) => {
    if (!fired) return;
    fired = false;
    e.preventDefault();
    e.stopPropagation();
  };

  node.addEventListener("pointerdown", down);
  node.addEventListener("pointermove", move);
  node.addEventListener("pointerup", stop);
  node.addEventListener("pointercancel", stop);
  node.addEventListener("contextmenu", menu);
  node.addEventListener("click", click, true);
  return {
    update(next: (() => void) | null) {
      callback = next;
    },
    destroy() {
      stop();
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", stop);
      node.removeEventListener("pointercancel", stop);
      node.removeEventListener("contextmenu", menu);
      node.removeEventListener("click", click, true);
    },
  };
}

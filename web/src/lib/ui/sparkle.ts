// Little celebrations for a tap that did something: a burst of dots out of an element (a star that
// was pinned) and a one-off CSS animation started again on demand. Both do nothing when the device
// asks for less motion. The dots are fixed to the page's top layer (`sparkle` in app.css), so no
// parent's overflow clips them; their place comes in through CSS variables (CSSOM, so the CSP's
// ban on inline style attributes doesn't apply).
import { reducedMotion } from "./motion.ts";

const COLOURS = ["var(--color-star)", "var(--color-brand-1)", "#facc15", "var(--color-brand-2)"];

/** Dots flying out from the middle of `el` in a ring, fading as they go. */
export function sparkle(el: Element, count = 8) {
  if (reducedMotion()) return;
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * 2 * Math.PI + Math.random() * 0.5;
    const distance = 18 + Math.random() * 14;
    const dot = document.createElement("span");
    dot.className = "sparkle";
    dot.setAttribute("aria-hidden", "true");
    dot.style.setProperty("--x", `${x}px`);
    dot.style.setProperty("--y", `${y}px`);
    dot.style.setProperty("--dx", `${(Math.cos(angle) * distance).toFixed(1)}px`);
    dot.style.setProperty("--dy", `${(Math.sin(angle) * distance).toFixed(1)}px`);
    dot.style.background = COLOURS[i % COLOURS.length]!;
    dot.addEventListener("animationend", () => dot.remove(), { once: true });
    document.body.append(dot);
  }
}

/** Plays the animation class `cls` (e.g. "animate-pop") on `el` again from its start. */
export function replay(el: Element | null | undefined, cls: string) {
  if (!el || reducedMotion()) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth; // a style flush in between, or the browser keeps the old run
  el.classList.add(cls);
  el.addEventListener("animationend", () => el.classList.remove(cls), { once: true });
}

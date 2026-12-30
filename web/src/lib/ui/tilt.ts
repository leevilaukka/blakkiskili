// The loading drinks stay level when the phone is tilted (LoadingGlass.svelte): --tilt on the svg turns
// the drink inside its glass. Only where the sensor needs no question (Android, mostly): an iPhone
// would ask for permission, which a joke isn't worth. The sensor is listened to only while a glass is on the
// page, and what it says goes nowhere. Not with reduced motion.
import { reducedMotion } from "./motion.ts";
import { levelAngle, settled, slosh } from "./tilt-core.ts";

const glasses = new Set<SVGElement>();
let state = { angle: 0, speed: 0 };
let target = 0;
let frame = 0;
let last = 0;

function draw(now: number) {
  state = slosh(state, target, (now - last) / 1000);
  last = now;
  const done = settled(state, target);
  if (done) state = { angle: target, speed: 0 };
  for (const g of glasses) g.style.setProperty("--tilt", `${state.angle.toFixed(2)}deg`);
  frame = done ? 0 : requestAnimationFrame(draw);
}

function onTilt(e: DeviceOrientationEvent) {
  if (e.beta === null || e.gamma === null) return; // a computer without the sensor says so once
  target = levelAngle(e.beta, e.gamma, screen.orientation?.angle ?? 0);
  if (frame || settled(state, target)) return;
  last = performance.now();
  frame = requestAnimationFrame(draw);
}

/** The sensor may be read without asking. Chrome has requestPermission as Safari does, but also says what is already granted. */
async function allowed(): Promise<boolean> {
  if (typeof DeviceOrientationEvent === "undefined") return false;
  if (typeof (DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission !== "function") return true;
  try {
    const states = await Promise.all(["accelerometer", "gyroscope"].map((name) => navigator.permissions.query({ name: name as PermissionName })));
    return states.every((s) => s.state === "granted");
  } catch {
    return false; // Safari doesn't know these names
  }
}

/** An action for the drink's svg. */
export function tilting(el: SVGElement) {
  if (reducedMotion()) return;
  glasses.add(el);
  el.style.setProperty("--tilt", `${state.angle.toFixed(2)}deg`);
  // the glass may be gone by the answer; listening twice to the same function is once
  void allowed().then((yes) => yes && glasses.has(el) && window.addEventListener("deviceorientation", onTilt));
  return {
    destroy() {
      glasses.delete(el);
      if (glasses.size) return;
      window.removeEventListener("deviceorientation", onTilt);
      cancelAnimationFrame(frame);
      frame = 0;
      state = { angle: 0, speed: 0 };
      target = 0;
    },
  };
}

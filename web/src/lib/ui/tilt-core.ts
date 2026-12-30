// The loading drinks' level (tilt.ts), without the browser: test/tilt.test.ts.

/** The most a drink leans in its glass, in degrees: past it an emptied glass would show its corner. */
export const MAX_TILT = 20;

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/**
 * How far true up is from the screen's up, in degrees clockwise: what keeps a drink level in a phone
 * turned the other way. `beta` and `gamma` are deviceorientation's, `screen` is screen.orientation.angle.
 * A phone lying flat has no up on its screen, so the lean fades out as it is laid down.
 */
export function levelAngle(beta: number, gamma: number, screen: number): number {
  const x = -Math.cos(rad(beta)) * Math.sin(rad(gamma));
  const y = Math.sin(rad(beta));
  const turned = (Math.atan2(x, y) * 180) / Math.PI - screen;
  const angle = ((((turned + 180) % 360) + 360) % 360) - 180;
  const upright = Math.min(1, Math.hypot(x, y) / 0.35);
  return Math.max(-MAX_TILT, Math.min(MAX_TILT, angle)) * upright;
}

export interface Slosh {
  angle: number;
  speed: number;
}

const PULL = 90;
const DRAG = 5;

/** One step of `dt` seconds towards `target`: a loose spring, so the drink goes past level and back a few times. */
export function slosh({ angle, speed }: Slosh, target: number, dt: number): Slosh {
  const step = Math.min(dt, 1 / 30); // a tab that slept doesn't throw the drink about
  const next = speed + (PULL * (target - angle) - DRAG * speed) * step;
  return { angle: Math.max(-MAX_TILT, Math.min(MAX_TILT, angle + next * step)), speed: next };
}

export const settled = (s: Slosh, target: number) => Math.abs(s.speed) < 0.2 && Math.abs(target - s.angle) < 0.1;

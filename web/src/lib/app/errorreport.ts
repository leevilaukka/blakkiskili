// Errors the site hits in the browser, reported to the server (POST /api/client-errors, see
// src/server/api/errors.ts), which passes them to the admins. Without this they would only show in
// the person's own console.
//
// A report holds the error's name and message, its places in our own scripts and the page's route
// id ("/groups/[id]"), never the address, the session or the account. What isn't ours is left out:
// browser extensions' errors, other origins' scripts ("Script error."), losing the connection, and
// pages left open over a deploy whose old scripts are gone. A few reports per page load at most.
// What our Content-Security-Policy blocked of our own scripts' doing is reported the same way
// (policyreport.ts).

import type { ClientErrorReport } from "#shared/api.ts";
import { ApiError } from "../api.ts";
import { violationReport } from "./policyreport.ts";

const MAX_PER_LOAD = 5;
const NOT_OURS = [
  /^Script error\.?$/,
  // fetch() without a connection, in Chrome, Firefox and Safari.
  /^Failed to fetch$/,
  /^NetworkError when attempting to fetch resource\.?$/,
  /^Load failed$/,
  // A page opened before a deploy loading a chunk the new build no longer has.
  /dynamically imported module|Importing a module script failed/,
  // Chrome's ResizeObserver notice, harmless.
  /^ResizeObserver loop/,
];

let installed = false;
let sent = 0;
const seen = new Set<string>();
let routeOf: () => string | null = () => null;

/** Once, from the root layout: reports what nothing else caught. `route` gives the page's route id. */
export function installErrorReporting(route: () => string | null): void {
  routeOf = route;
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => reportError(e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => reportError(e.reason));
  document.addEventListener("securitypolicyviolation", (e) => {
    try {
      send(violationReport(e, location.origin, routeOf()));
    } catch {
      // as in reportError
    }
  });
}

/** Reports one error (the SvelteKit hook and the listeners above). Never throws. */
export function reportError(error: unknown, route?: string | null): void {
  try {
    send(describe(error, route === undefined ? routeOf() : route));
  } catch {
    // Reporting must never be the next error.
  }
}

/** Each once per page load, and only so many. */
function send(report: ClientErrorReport | null): void {
  if (!report) return;
  const key = `${report.name}|${report.message}|${report.frames[0] ?? ""}`;
  if (seen.has(key) || sent >= MAX_PER_LOAD) return;
  seen.add(key);
  sent++;
  void fetch("/api/client-errors", {
    method: "POST",
    credentials: "same-origin",
    keepalive: true,
    headers: { "content-type": "application/json", "x-kili": "1" },
    body: JSON.stringify(report),
  }).catch(() => {});
}

function describe(error: unknown, route: string | null): ClientErrorReport | null {
  // The API's answers are the server's to report (a 5xx already was), and the page shows them.
  if (error instanceof ApiError) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  const name = error instanceof Error ? error.name : "Error";
  const message = (error instanceof Error ? error.message : typeof error === "string" ? error : "").trim();
  if (!message || NOT_OURS.some((re) => re.test(message))) return null;
  const stack = error instanceof Error && typeof error.stack === "string" ? error.stack : "";
  const frames = ownFrames(stack);
  // A stack wholly in someone else's scripts (an extension's, a Google script on the Cast pages).
  if (stack && frames.length === 0 && /:\d+:\d+/.test(stack)) return null;
  return { name: name.slice(0, 60), message: message.slice(0, 300), frames, route };
}

/**
 * The places in our own build, as "/_app/…js:line:col", from Chrome's "at f (url:1:2)" and
 * Firefox's and Safari's "f@url:1:2" alike.
 */
export function ownFrames(stack: string): string[] {
  const origin = typeof location === "undefined" ? "" : location.origin;
  const frames: string[] = [];
  for (const m of stack.matchAll(/(https?:\/\/[^\s/()]+)(\/_app\/[^\s():]+\.js):(\d+):(\d+)/g)) {
    if (m[1] === origin) frames.push(`${m[2]}:${m[3]}:${m[4]}`);
    if (frames.length === 8) break;
  }
  return frames;
}

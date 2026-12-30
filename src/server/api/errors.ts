// Errors the website hits in browsers (web/src/lib/app/errorreport.ts), passed to the admins through
// the error reporter (src/ops/errors.ts). Signed in or not, with no account or session attached:
// a report is the error's name and message, frames in our own scripts (mapped back to source lines
// with the build's source maps) and the page's route id.
// Anyone can post one, so everything is checked and trimmed here, the message is scrubbed of
// addresses' queries and fragments, invite codes and long token-like strings, and the reporter
// marks it unverified and holds browser reports to a small budget of messages of their own.

import type { ClientErrorReport } from "../../../shared/api.ts";
import { fail, readJsonBody } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { fromActivity, limitByIp, open } from "./guards.ts";

const NAME = /^[A-Za-z_$][\w$]{0,59}$/;
// Our build's scripts: /_app/immutable/chunks/x.js:1:2345 (the page reports them without the origin).
const FRAME = /^\/_app\/(?!.*\.\.)[\w\-./]{1,150}\.js:\d{1,7}:\d{1,7}$/;
// SvelteKit route ids: /groups/[id], /(app)/log…
const ROUTE = /^\/[\w\-/[\]().=]{0,99}$/;
const MAX_FRAMES = 8;

/**
 * What may identify someone, out of an error message: addresses' queries and fragments, invite
 * codes, tokens, and the piece of the text a JSON error quotes.
 */
export function scrubMessage(text: string): string {
  if (/\bJSON\b/.test(text)) text = text.replace(/["'][^]*["']/, "…");
  return text
    .replace(/[?#][^\s"'`)]*/g, "…")
    .replace(/\/(liity|jam|join|screen)\/[^\s"'`/)]+/g, "/$1/…")
    .replace(/[A-Za-z0-9_\-+/=]{24,}/g, "…")
    .slice(0, 300);
}

/** The report, checked and trimmed, or null when it isn't one. */
export function parseClientError(body: Record<string, unknown>): ClientErrorReport | null {
  const message = typeof body.message === "string" ? scrubMessage(body.message.trim()) : "";
  if (!message) return null;
  const name = typeof body.name === "string" && NAME.test(body.name) ? body.name : "Error";
  const frames = Array.isArray(body.frames) ? body.frames.filter((f): f is string => typeof f === "string" && FRAME.test(f)).slice(0, MAX_FRAMES) : [];
  const route = typeof body.route === "string" && ROUTE.test(body.route) ? body.route : null;
  return { name, message, frames, route };
}

export function errorRoutes(api: Api): Routes {
  return {
    // The Discord Activity's page runs on Discord's proxy's origin, so it may report too.
    "/api/client-errors": {
      POST: fromActivity(
        open(limitByIp("clientError")(async (c) => {
          const body = await readJsonBody(c.req);
          const report = body && parseClientError(body);
          if (!report) return fail(400, "invalid");
          // Back to source lines with the build's source maps (src/server/sourcemaps.ts).
          if (api.opts.sourceMaps) report.frames = await api.opts.sourceMaps.mapAll(report.frames);
          api.opts.errors?.reportBrowser(report);
          return new Response(null, { status: 204 });
        })),
      ),
    },
  };
}

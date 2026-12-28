// Live updates over server-sent events (see ../sse.ts for the Hub).
//
// Channels: "u:<account>" a person's dashboard, "g:<group>:<account>" a group page as one of its
// members sees it, "s:<token hash>" an event screen.

import type { ChartData } from "../../../shared/api.ts";
import { packChart } from "../../../shared/chartwire.ts";
import type { Services } from "../../services/index.ts";
import { fail } from "../http.ts";
import { Hub, type HubOptions, type Subscription } from "../sse.ts";
import { changesJson, type BoardView, type Sent } from "../livewire.ts";
import type { Ctx } from "./context.ts";
import { wholeView, type Views } from "./views.ts";

// A group's chart is the same object for everyone watching it (views.ts builds a board once and
// shares it), and nearly all of what is sent: it is written out once, not once per viewer.
const charts = { plain: new WeakMap<ChartData, string>(), packed: new WeakMap<ChartData, string>() };
function chartJson(chart: ChartData, packed: boolean): string {
  const written = packed ? charts.packed : charts.plain;
  let json = written.get(chart);
  if (json === undefined) written.set(chart, (json = JSON.stringify(packed ? packChart(chart) : chart)));
  return json;
}
/** A view as JSON; every view has a chart and other fields. */
export function viewJson({ chart, ...rest }: { chart: ChartData }, packed: boolean): string {
  return `${JSON.stringify(rest).slice(0, -1)},"chart":${chartJson(chart, packed)}}`;
}

export function createLive(services: Services, views: Views, timing?: Pick<HubOptions, "tickMs" | "minGapMs" | "stallMs" | "maxTotal" | "maxPerOwner">) {
  const hub = new Hub({
    bus: services.bus,
    ...timing,
    // Suspended by an admin (services/restrictions.ts): the pages' routes answer 403 then, so no stream either.
    sessionAlive: (hash) => {
      const session = services.webSessions.byHash(hash);
      return !!session && !services.restrictions.blocking(session.accountId, "all");
    },
    encode(data, form, sent) {
      const view = data as BoardView | { chart: ChartData };
      if (!("board" in view)) return { text: viewJson(view, form !== "plain") };
      if (form === "changes" || form === "moves") return changesJson(view, sent as Sent | undefined, form === "moves");
      return { text: viewJson(wholeView(view), form === "packed") };
    },
    channelsFor(change, watched) {
      const groupIds = new Set<string>(change.groupId ? [change.groupId] : []);
      if (change.accountId && watched.some((w) => !w.startsWith("u:"))) for (const g of services.groups.groupIdsOf(change.accountId)) groupIds.add(g);
      const out: string[] = [];
      for (const w of watched) {
        if (w.startsWith("u:")) {
          if (w === `u:${change.accountId}`) out.push(w);
        } else if (w.startsWith("g:")) {
          const [, groupId, accountId] = w.split(":");
          if (groupIds.has(groupId!) || accountId === change.accountId) out.push(w);
        } else if (w.startsWith("s:")) {
          if (w === `s:${change.screenHash}`) {
            out.push(w);
            continue;
          }
          const access = services.screens.byHash(w.slice(2));
          if (access && ((access.groupId && groupIds.has(access.groupId)) || (access.accountId && access.accountId === change.accountId))) out.push(w);
        }
      }
      return out;
    },
    render(channel) {
      if (channel.startsWith("u:")) {
        const p = services.accounts.get(channel.slice(2));
        return p ? views.dashboard(p) : null;
      }
      if (channel.startsWith("g:")) {
        const [, groupId, accountId] = channel.split(":");
        return groupId && accountId ? views.groupBoardView(accountId, groupId) : null;
      }
      if (channel.startsWith("s:")) {
        const access = services.screens.byHash(channel.slice(2));
        if (access) services.screens.castSeen(access.hash); // rendered at every tick while someone watches
        return access ? views.screenBoardView(access) : null;
      }
      return null;
    },
  });

  /**
   * An event stream of `channel`; `owner` (an account or a screen) has a limit on open streams.
   * With ?chart=moves a group comes as what changed since the last message (shared/livewire.ts), and
   * with ?chart=changes, as pages opened before that ask, whole again when the hour changes,
   * and with ?chart=packed charts come in their small form (shared/chartwire.ts).
   * A signed-in request's stream is bound to its session and ends when that session does.
   */
  function stream(c: Ctx, channel: string, owner: string): Response {
    const session = c.sessionToken ? services.webSessions.tokenHash(c.sessionToken) : undefined;
    const asked = c.url.searchParams.get("chart");
    const form = asked === "moves" || asked === "changes" || asked === "packed" ? asked : "plain";
    if (!hub.hasRoom(owner)) return fail(429, "too_many_streams");
    // Streams stay open for hours; Bun would close them after its idle timeout.
    c.server.timeout(c.req, 0);
    const encoder = new TextEncoder();
    let sub: Subscription | null = null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        sub = hub.subscribe(
          channel,
          owner,
          (text, last) => {
            // Something sent earlier is still waiting to go out: don't queue more behind it.
            if (!last && controller.desiredSize !== null && controller.desiredSize <= 0) return false;
            controller.enqueue(encoder.encode(text));
          },
          () => controller.close(),
          session,
          form,
        );
      },
      // Called when what was sent has gone out.
      pull() {
        sub?.drained();
      },
      cancel() {
        sub?.();
      },
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
    });
  }

  return {
    stream,
    /** Tells the owner's open pages to stop (signed out everywhere). */
    endOwner: (owner: string) => hub.endOwner(owner),
    /** Tells the open pages of one browser's session to stop (signed out). */
    endSession: (sessionToken: string) => hub.endSession(services.webSessions.tokenHash(sessionToken)),
    viewers: () => hub.viewers,
    /** Streams closed since last asked, as nothing got through to them. */
    takeStalled: () => hub.takeStalled(),
    stalledTotal: () => hub.stalledTotal,
    close: () => hub.close(),
  };
}

export type Live = ReturnType<typeof createLive>;

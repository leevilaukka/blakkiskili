/**
 * The estimate in the header (components/layout/HeaderEstimate.svelte): on every page while it is above
 * zero, and on the home page once its big number has scrolled under the header. Home and a group's
 * page give it theirs as they come (`noteEstimate`); on the others the layout asks for it
 * (`refreshEstimate`): every 30 s, on a page change, and when a drink or the account changes.
 */
import { api } from "../api.ts";
import { keep } from "../cache.ts";
import { outbox } from "../drinks/outbox.svelte.ts";
import { withWaiting } from "../offline/offline.ts";
import { estimateFeed } from "./headerestimate-core.ts";
import { watchUnderHeader } from "./underheader.ts";

export const headerEstimate = $state<{ permille: number | null; homeScrolledAway: boolean }>({ permille: null, homeScrolledAway: false });

const feed = estimateFeed({
  async ask() {
    const answer = await api.dashboard();
    const dash = outbox.waiting.length ? await withWaiting(answer) : answer;
    return { permille: dash.permille, keep: () => void keep("dashboard", dash) }; // home then opens with the same number
  },
  set: (permille) => void (headerEstimate.permille = permille),
  now: () => Date.now(),
});

export const noteEstimate = feed.take;
export const refreshEstimate = feed.refresh;
export const resetEstimate = feed.reset;

/** `use:homeEstimate` on the home page's big number. */
export function homeEstimate(node: HTMLElement) {
  const stop = watchUnderHeader(node, (under) => (headerEstimate.homeScrolledAway = under));
  return {
    destroy() {
      stop();
      headerEstimate.homeScrolledAway = false;
    },
  };
}

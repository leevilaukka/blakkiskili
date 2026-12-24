// A page's live data in the browser: followWith (live-core.ts) with EventSource and the page's visibility.

import type { ChartData } from "#shared/api.ts";
import { followWith, type Live, type LiveEnv, type LiveHandlers, type LiveOptions } from "./live-core.ts";

export type { Live } from "./live-core.ts";

const browser: LiveEnv = {
  connect(url, on) {
    const source = new EventSource(url);
    source.addEventListener("update", (e) => on.update((e as MessageEvent<string>).data));
    source.addEventListener("end", () => on.end());
    source.onerror = () => on.error(source.readyState === EventSource.CLOSED);
    return source;
  },
  hidden: () => document.visibilityState === "hidden",
  floating: () => !!(window as { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window,
  watch(visibility, online) {
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", online);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", online);
    };
  },
};

/** Follows `url`'s stream until stopped, or until the server says there is nothing more to follow. */
export const follow = <T extends { chart: ChartData }>(url: string, on: LiveHandlers<T>, opts?: LiveOptions): Live => followWith(browser, url, on, opts);

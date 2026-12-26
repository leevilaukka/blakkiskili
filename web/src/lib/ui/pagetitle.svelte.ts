import { watchUnderHeader } from "./underheader.ts";

/**
 * Large titles, as a phone's own apps have them: a page's big heading scrolls up under the header,
 * and once it has gone the header names the page in place of the wordmark (the layout's brand,
 * phones only). `use:largeTitle` on the page's h1; for a heading whose text changes (a group's
 * name), pass it: `use:largeTitle={group.name}`.
 */
export const pageTitle = $state({ text: "", shown: false });

/** The heading the title is from: the page left may let go after the next one took over. */
let owner: HTMLElement | null = null;

export function largeTitle(node: HTMLElement, text?: string) {
  owner = node;
  pageTitle.text = (text ?? node.textContent ?? "").trim();
  const stop = watchUnderHeader(node, (under) => {
    if (owner === node) pageTitle.shown = under;
  });
  return {
    update(next?: string) {
      if (owner === node) pageTitle.text = (next ?? node.textContent ?? "").trim();
    },
    destroy() {
      stop();
      if (owner !== node) return;
      owner = null;
      pageTitle.text = "";
      pageTitle.shown = false;
    },
  };
}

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
  let frame = 0;
  const check = () => {
    frame = 0;
    if (owner !== node) return;
    const header = document.querySelector("header[data-titlebar]")?.getBoundingClientRect().bottom ?? 0;
    pageTitle.shown = node.getBoundingClientRect().bottom <= header;
  };
  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(check);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  check();
  return {
    update(next?: string) {
      if (owner === node) pageTitle.text = (next ?? node.textContent ?? "").trim();
    },
    destroy() {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
      if (owner !== node) return;
      owner = null;
      pageTitle.text = "";
      pageTitle.shown = false;
    },
  };
}

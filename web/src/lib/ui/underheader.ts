/** Tells `on` whether `node` has scrolled up under the sticky header, now and as the page scrolls; returns how to stop. */
export function watchUnderHeader(node: HTMLElement, on: (under: boolean) => void): () => void {
  let frame = 0;
  const check = () => {
    frame = 0;
    const header = document.querySelector("header[data-titlebar]")?.getBoundingClientRect().bottom ?? 0;
    on(node.getBoundingClientRect().bottom <= header);
  };
  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(check);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  check();
  return () => {
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onScroll);
    cancelAnimationFrame(frame);
  };
}

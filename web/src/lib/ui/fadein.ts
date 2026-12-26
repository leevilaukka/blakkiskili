/**
 * `use:fadeIn` on an image: one still loading fades in once it has arrived, as a phone's own lists
 * show their pictures, instead of popping in line by line. One already in the browser's cache is
 * there at once. Reduced motion: the global rule in app.css zeroes the transition.
 */
export function fadeIn(img: HTMLImageElement) {
  if (img.complete && img.naturalWidth > 0) return;
  img.classList.add("opacity-0", "transition-opacity", "duration-300");
  const show = () => img.classList.remove("opacity-0");
  img.addEventListener("load", show, { once: true });
  img.addEventListener("error", show, { once: true });
  return {
    destroy() {
      img.removeEventListener("load", show);
      img.removeEventListener("error", show);
    },
  };
}

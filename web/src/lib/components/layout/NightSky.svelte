<!--
  The New Year look's sky (#lib/ui/newyearlook.ts), fetched only on its two days: a canvas inside the
  page top's .page-red, whichever page is open, so it moves and ends with it. A few fireworks go off
  as the site opens, and at midnight, and then stay still, on the pages opened after it too, and the stars twinkle; both keep clear of the page top's text and the header.
-->
<script lang="ts">
  import { type Box, type Burst, clearOf, endOf, FIREWORK_COLORS } from "#lib/ui/fireworks-core.ts";
  import { drawBursts, drawStars, starLayers } from "#lib/ui/fireworks.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";

  /** `greeting`: the year just greeted; the fireworks go off again as it comes. */
  let { headerHeight, greeting }: { headerHeight: number; greeting: number | null } = $props();

  // Where they go, as parts of the window's width and the sky's height under the header; the first are the biggest.
  const NARROW = [[0.85, 0.45, 80], [0.6, 0.2, 38], [0.97, 0.85, 45], [0.06, 0.9, 40]] as const;
  const WIDE = [[0.45, 0.42, 70], [0.95, 0.5, 90], [0.05, 0.55, 75], [0.36, 0.25, 38], [0.54, 0.75, 45]] as const;

  const KINDS = ["core", "ring", "split", "round", "round"] as const;

  /** When the fireworks started: once as the site opens (or the look is turned on) and at midnight, not again on each page. */
  let started: number | null = null;
  let greeted: number | null = null;

  /** Where an element is in the document by the layout alone, whatever moves it just now. */
  function place(el: HTMLElement) {
    let [left, top] = [0, 0];
    for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) {
      left += e.offsetLeft;
      top += e.offsetTop;
    }
    return { left, top };
  }

  const COVERS = ".btn:not(.btn-ghost), input, select";
  const moved = (r: DOMRect, dx: number, dy: number): Box => ({ left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy });

  /** The text in an element whose place in the document is `at`. Buttons and cards cover the sky, so theirs doesn't count. */
  function textBoxes(el: HTMLElement, at: { left: number; top: number }): Box[] {
    const now = el.getBoundingClientRect();
    const [dx, dy] = [at.left - now.left, at.top - now.top];
    const boxes: Box[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.textContent?.trim() || text.parentElement?.closest(el.matches("header") ? "option" : `.card, ${COVERS}`)) continue;
      range.selectNodeContents(text);
      for (const r of range.getClientRects()) boxes.push(moved(r, dx, dy));
    }
    return boxes;
  }

  function light(red: HTMLElement) {
    const pageTop = red.parentElement!;
    const sky = document.createElement("span");
    sky.className = "absolute";
    const layers = starLayers(sky);
    const canvas = document.createElement("canvas");
    canvas.className = "absolute top-0 left-0 forced-colors:hidden";
    sky.append(canvas);
    red.append(sky);
    let frame = 0;
    const start = (started ??= performance.now());

    function draw() {
      cancelAnimationFrame(frame);
      const at = place(pageTop);
      const width = document.documentElement.clientWidth;
      const style = getComputedStyle(pageTop);
      const px = (name: string) => parseFloat(style.getPropertyValue(name)) * parseFloat(getComputedStyle(document.documentElement).fontSize) || 0;
      const height = Math.max(1, Math.round(at.top + pageTop.offsetHeight + px("--gap") + px("--over")));
      // .page-red starts 100vw left of the page top and 100vh above it
      sky.style.left = `${-(at.left + red.offsetLeft)}px`;
      sky.style.top = `${-(at.top + red.offsetTop)}px`;
      const boxes = textBoxes(pageTop, at);
      const now = pageTop.getBoundingClientRect();
      const covers = [...pageTop.querySelectorAll(COVERS)].map((el) => moved(el.getBoundingClientRect(), at.left - now.left, at.top - now.top));
      const header = document.querySelector<HTMLElement>("header[data-titlebar]");
      const wide = width > 640;
      const spots: Burst[] = (wide ? WIDE : NARROW).map(([x, y, r], i) => ({
        kind: KINDS[i]!,
        x: x * width,
        y: headerHeight + y * (height - headerHeight),
        r,
        color: FIREWORK_COLORS[i]!,
        at: 150 + i * 280,
      }));
      const bursts = clearOf(spots, boxes, covers, headerHeight);
      drawStars(layers, width, height, Math.round(width / 8), header ? [...boxes, ...textBoxes(header, { left: 0, top: 0 })] : boxes);
      const end = endOf(bursts);
      const step = () => {
        const t = reducedMotion() ? Infinity : performance.now() - start;
        drawBursts(canvas, width, height, bursts, t);
        if (t < end) frame = requestAnimationFrame(step);
      };
      step();
    }

    const sizes = new ResizeObserver(draw); // calls it at once too
    sizes.observe(pageTop);
    window.addEventListener("resize", draw);
    // the text may have changed without the page top's size doing so (an answer that arrived)
    const later = setTimeout(draw, 3000);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(later);
      sizes.disconnect();
      window.removeEventListener("resize", draw);
      sky.remove();
    };
  }

  $effect(() => {
    void headerHeight;
    if (greeting !== null && greeting !== greeted) {
      greeted = greeting;
      started = null;
    }
    let red: HTMLElement | null = null;
    let out: (() => void) | undefined;
    const look = () => {
      if (red?.isConnected) return;
      out?.();
      out = undefined;
      red = document.querySelector<HTMLElement>("#app .page-red");
      if (red) out = light(red);
    };
    look();
    const pages = new MutationObserver(look);
    pages.observe(document.getElementById("app")!, { childList: true, subtree: true });
    return () => {
      pages.disconnect();
      out?.();
    };
  });
</script>

<!--
  The New Year look's firework show (#lib/ui/newyearlook.ts), opened from the header or midnight's card: fireworks over the
  whole window until it is closed, the year among them, and one more wherever the sky is tapped. With
  less motion they stand still, and a tap adds one. Some open into the site's goat or a drink.
  `greet` (opened from midnight's card, or midnight comes while it is open): it begins with the goat's wishes under the year.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { fade } from "svelte/transition";
  import NightDialog from "./NightDialog.svelte";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { type Box, type Burst, clearOf, FIREWORK_COLORS, type Kind, KINDS, lightAt, nextBurst, roomFor, SHOW_MOST, staysOf } from "#lib/ui/fireworks-core.ts";
  import { type Shape, SHAPE_NAMES } from "#lib/ui/fireworkshapes.ts";
  import { drawShow, drawStars, type Letter, lettersIn, shapeAt } from "#lib/ui/fireworks.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";

  let { year, greet, onclose }: { year: number; greet: boolean; onclose: () => void } = $props();

  const YEAR_EVERY_MS = 14_000;
  const GREET_MS = 9000;
  let tapped = $state(false);
  let greeting = $state(false);
  let wishes = $state<HTMLElement>();
  let hail: () => void = () => {};
  $effect(() => {
    if (greet) untrack(() => hail());
  });
  let fire: (x: number, y: number) => void = () => {};

  function start(canvas: HTMLCanvasElement, stars: HTMLCanvasElement[]) {
    const still = reducedMotion();
    // The show's own clock: it stops while the page is hidden, so nothing piles up meanwhile.
    let now = 0;
    let last = performance.now();
    let frame = 0;
    let nextAt = 1900;
    let yearAt = 300;
    let greetUntil = 0;
    let bursts: Burst[] = [];
    let letters: Letter[] = []; // the year
    let pictures: Letter[] = [];
    let turn = 0;
    let taps = 0;
    let deck: Shape[] = [];
    let kinds: Kind[] = [];
    const size = () => [window.innerWidth, window.innerHeight] as const;
    const font = getComputedStyle(canvas).fontFamily;

    const yearBox = (): Box => {
      const [w, h] = size();
      const tall = Math.min(h * 0.24, w * 0.33, 220);
      return { left: 0, right: w, top: h * 0.32 - tall / 2, bottom: h * 0.32 + tall / 2 };
    };
    const showYear = (at: number) => (letters = lettersIn(String(year), yearBox(), "700", font, FIREWORK_COLORS[0]!, at));
    const add = (b: Burst) => (bursts = [...bursts, b].slice(-SHOW_MOST));
    const pictureSize = () => Math.max(96, Math.min(...size(), 900) * 0.25);
    /** The next picture: each comes once before any comes again. */
    const nextShape = () => {
      if (!deck.length) deck = [...SHAPE_NAMES].sort(() => Math.random() - 0.5);
      return deck.pop()!;
    };
    /** A firework of the next kind, dealt the same way. */
    const next = () => {
      if (!kinds.length) kinds = [...KINDS].sort(() => Math.random() - 0.5);
      return nextBurst(Math.random, ...size(), now, kinds.pop()!);
    };
    const addPicture = (shape: Shape, x: number, y: number) => {
      const picture = shapeAt(shape, x, y, pictureSize(), now);
      if (picture) pictures = [...pictures, picture].slice(-4);
    };
    /** What is left readable while it shows: the year, the pictures and the greeting. */
    const taken = (): Box[] => {
      const box = yearBox();
      const wide = Math.min(box.right, (box.bottom - box.top) * 3.4) / 2;
      const middle = box.right / 2;
      return [...(letters.length ? [{ ...box, left: middle - wide, right: middle + wide }] : []), ...pictures.map((p) => ({ left: p.x - p.size / 2, right: p.x + p.size / 2, top: p.y - p.size / 2, bottom: p.y + p.size / 2 })), ...(greeting && wishes ? [{ left: (box.right - wishes.offsetWidth) / 2, right: (box.right + wishes.offsetWidth) / 2, top: wishes.offsetTop, bottom: wishes.offsetTop + wishes.offsetHeight }] : [])];
    };

    const draw = () => drawShow(canvas, ...size(), bursts, [...letters, ...pictures], still ? null : now);
    hail = () => {
      greeting = true;
      greetUntil = now + GREET_MS;
      showYear(now + 300);
      for (const l of letters) l.stays = GREET_MS - 2500;
      yearAt = now + YEAR_EVERY_MS;
      if (!still) return;
      pictures = [];
      draw();
    };
    function step() {
      const t = performance.now();
      now += Math.min(100, t - last);
      last = t;
      bursts = bursts.filter((b) => lightAt(now - b.at, staysOf(b.kind)) > 0);
      letters = letters.filter((l) => lightAt(now - l.at, l.stays) > 0);
      pictures = pictures.filter((p) => lightAt(now - p.at, p.stays) > 0);
      if (greeting && now >= greetUntil) greeting = false;
      if (now >= yearAt) {
        showYear(now);
        yearAt = now + YEAR_EVERY_MS;
      }
      if (now >= nextAt) {
        const shape = turn++ % 3 === 0 ? nextShape() : null;
        const room = shape && roomFor(Math.random, ...size(), pictureSize(), taken());
        if (shape && !room) deck.push(shape); // its turn comes once there is room
        if (shape && room) addPicture(shape, room.x, room.y);
        else for (const b of clearOf([next()], taken(), [], -Infinity)) add(b);
        nextAt = now + 300 + Math.random() * 650;
      }
      draw();
      frame = requestAnimationFrame(step);
    }

    fire = (x, y) => {
      tapped = true;
      if (++taps % 3 === 0) addPicture(nextShape(), x, y);
      else add({ ...next(), x, y });
      if (still) draw();
    };
    const sky = () => {
      drawStars(stars, ...size(), 110, []);
      if (letters.length) {
        const { at, stays } = letters[0]!;
        for (const l of showYear(at)) l.stays = stays;
      }
      if (still) draw();
    };
    if (still) {
      const [w, h] = size();
      showYear(0);
      addPicture("goat", w * 0.5, h * 0.62);
      bursts = [[0.16, 0.8], [0.84, 0.78], [0.16, 0.1], [0.7, 0.1]].map(([x, y], i) => ({ kind: (["core", "ring", "split", "palm"] as const)[i]!, x: x! * w, y: y! * h, r: Math.min(w, h, 900) * 0.12, color: FIREWORK_COLORS[i + 1]!, at: i }));
    }
    sky();
    if (!still) step();
    window.addEventListener("resize", sky);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", sky);
    };
  }
</script>

<NightDialog label={fill(T.party.new_year_show, { year })} {start} ontap={(x, y) => fire(x, y)} {onclose}>
  <!-- the year as text only where canvases don't show (contrast themes) -->
  <p class="absolute inset-x-0 top-[25%] m-0 hidden text-center text-[8rem] leading-none font-bold forced-colors:block" aria-hidden="true">{year}</p>
  {#if greeting}
    <div bind:this={wishes} class="pointer-events-none absolute top-[48%] left-1/2 grid w-max max-w-[92vw] -translate-x-1/2 justify-items-center text-center" out:fade={{ duration: reducedMotion() ? 0 : 700 }}>
      <img class="size-[min(8rem,17vh)] animate-story-zoom rounded-[12%] shadow-lg" src="/kili-256.jpg" alt="" width="256" height="256" />
      <p class="mt-3 mb-0 animate-story-in text-xl font-bold text-white/85 [animation-delay:200ms]">{T.party.new_year_kicker}</p>
      <p class="m-0 animate-story-in text-[min(3rem,8.5vw,11vh)] leading-tight font-bold [animation-delay:350ms]">{T.party.new_year_wish}</p>
    </div>
  {/if}
  <p class={["pointer-events-none absolute inset-x-0 bottom-[calc(1.5rem+var(--inset-bottom))] m-0 px-6 text-center text-white/80 transition-opacity duration-500 forced-colors:hidden", tapped && "opacity-0"]}>{T.party.new_year_tap}</p>
</NightDialog>

<!--
  The phones' tab bar's Juo button. A tap opens Lisää juoma. Holding it opens an arc of quick
  drinks above it (the favourites and "Toista"), like a phone's fingerprint quick launch: slide the
  finger onto one and let go to log it now, or let go anywhere else to cancel. A note above the
  bar then says what was logged, with Kumoa.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import type { DrinkItem, FavoriteItem, LogDrinkRequest } from "../../../shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { decimal1 } from "#lib/format.ts";
  import Icon from "#lib/Icon.svelte";

  let { current }: { current: boolean } = $props();

  type Choice = { key: string; description: string; standardDrinks: number; badge: string | null; short: string; drink: LogDrinkRequest; photo: string | null };

  const HOLD_MS = 350;
  // Angles from straight up, nearest first: the top, then alternately left and right. Five, 32°
  // apart, leave room for each circle's caption and fit a 360px-wide phone.
  const SLOTS = [0, 32, -32, 64, -64];
  const RADIUS = 140; // px from the button's centre to the arc's circles
  const SIZE = 46; // a circle's diameter in px
  const HIT = 40; // how near a circle's centre the finger must be to pick it
  const MOVE_CANCEL = 12; // moving this far before the menu opens means it wasn't a hold

  let favorites = $state<FavoriteItem[]>([]);
  let last = $state<DrinkItem | null>(null);
  let open = $state(false);
  let shown = $state(false); // one frame after `open`, so the circles slide out
  let hovered = $state<number | null>(null);
  let centre = $state({ x: 0, y: 0 });
  let note = $state<{ text: string; undo: boolean } | null>(null);

  let circle: HTMLSpanElement;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  let start: { x: number; y: number } | null = null;
  let swallowClick = false;
  let slideOut = 0; // the frame that starts the circles' slide; cancelled if the menu closes first
  let busy = $state(false); // a drink is being logged or taken back: Kumoa is off, a new hold waits

  // An Alko product's photo, through our server (src/web/photos.ts); user-added products have none.
  const photoUrl = (productId: string | null) => (productId ? `/api/products/${encodeURIComponent(productId)}/photo` : null);
  /** Photos that failed to load (none at Alko, or offline): their circles keep the emoji or letters. */
  let broken = $state<Record<string, true>>({});

  // A leading emoji becomes the circle's picture and the rest its caption; other names show
  // their first letters.
  const EMOJI = /^\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*\s*/u;
  function face(description: string): { badge: string; short: string } {
    const m = description.match(EMOJI);
    if (m) return { badge: m[0].trim(), short: description.slice(m[0].length) };
    return { badge: description.slice(0, 2), short: description };
  }

  // "Toista" goes straight up, where a finger slides without aiming; the first favourites nearest it.
  const choices = $derived.by<Choice[]>(() => {
    const favs: Choice[] = favorites.slice(0, last ? SLOTS.length - 1 : SLOTS.length).map((f) => ({
      key: `f${f.id}`,
      description: f.description,
      standardDrinks: f.standardDrinks,
      ...face(f.description),
      drink: { kind: "favorite", id: f.id },
      photo: photoUrl(f.productId),
    }));
    if (!last) return favs;
    return [{ key: "repeat", description: `Toista: ${last.description}`, standardDrinks: last.standardDrinks, badge: null, short: "Toista", drink: { kind: "repeat" }, photo: photoUrl(last.productId) }, ...favs];
  });

  // Circle centres on an arc above the button (at most 128° wide).
  const arc = $derived(
    choices.map((c, i) => {
      const rad = ((90 + (SLOTS[i] ?? 0)) * Math.PI) / 180;
      return { ...c, dx: RADIUS * Math.cos(rad), dy: -RADIUS * Math.sin(rad) };
    }),
  );
  const pointed = $derived(hovered === null ? null : (arc[hovered] ?? null));

  async function refresh() {
    await Promise.all([
      api.favorites().then((f) => (favorites = f.favorites), () => {}),
      api.lastDrink().then((r) => (last = r.drink), () => {}),
    ]);
  }

  onMount(() => {
    void refresh();
    // The drink page tells when it logs or takes one back, so "Toista" stays right.
    const changed = (e: Event) => (e as CustomEvent).detail !== "tab" && void refresh();
    window.addEventListener("kili:drinks", changed);
    return () => {
      window.removeEventListener("kili:drinks", changed);
      clearTimeout(holdTimer);
      clearTimeout(noteTimer);
      cancelAnimationFrame(slideOut);
    };
  });

  function buzz(ms: number) {
    try {
      navigator.vibrate?.(ms); // Android; iPhones ignore it
    } catch {}
  }

  function openMenu() {
    const r = circle.getBoundingClientRect();
    centre = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    hovered = null;
    open = true;
    swallowClick = true;
    buzz(12);
    slideOut = requestAnimationFrame(() => (shown = true));
  }

  function closeMenu() {
    cancelAnimationFrame(slideOut);
    open = false;
    shown = false;
    hovered = null;
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 || busy) return;
    start = { x: e.clientX, y: e.clientY };
    swallowClick = false;
    // Keep getting the finger's moves after it leaves the button.
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    void refresh();
    // Into the browser's cache while the finger holds, so the circles open with their photos.
    for (const c of choices) if (c.photo && !broken[c.photo]) new Image().src = c.photo;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(openMenu, HOLD_MS);
  }

  function onPointerMove(e: PointerEvent) {
    if (!start) return;
    if (!open) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_CANCEL) clearTimeout(holdTimer);
      return;
    }
    let best: number | null = null;
    let bestDistance = HIT;
    arc.forEach((s, i) => {
      const d = Math.hypot(e.clientX - (centre.x + s.dx), e.clientY - (centre.y + s.dy));
      if (d < bestDistance) [best, bestDistance] = [i, d];
    });
    if (best !== hovered && best !== null) buzz(6);
    hovered = best;
  }

  function onPointerUp() {
    clearTimeout(holdTimer);
    start = null;
    if (!open) return;
    const picked = pointed;
    closeMenu();
    if (picked) void logChoice(picked);
  }

  function onPointerCancel() {
    clearTimeout(holdTimer);
    start = null;
    if (open) closeMenu();
  }

  // A tap opens the page; after a hold the release must not also open it.
  function onClick() {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    void goto("/log");
  }

  function showNote(text: string, undo: boolean) {
    note = { text, undo };
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => (note = null), 6000);
  }

  async function logChoice(c: Choice) {
    busy = true;
    try {
      const added = await api.log(c.drink);
      showNote(`Lisätty: ${added.description}`, true);
      last = added;
      window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "tab" }));
    } catch (e) {
      showNote(errorText(e), false);
    } finally {
      busy = false;
    }
  }

  async function undo() {
    if (busy) return; // a second tap before the answer would take back the drink before it too
    busy = true;
    try {
      const undone = await api.undo();
      showNote(`Peruttu: ${undone.description}`, false);
      window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "tab" }));
      void refresh();
    } catch (e) {
      showNote(errorText(e), false);
    } finally {
      busy = false;
    }
  }
</script>

<!-- A button, not a link: a webview may show its own menu for a long-pressed link, which the page
     can't cancel (Telegram's Mini App does). touch-action and the callout off: the browser mustn't
     scroll, select or show a menu while the finger holds. The circle's ring is the bar's colour, so
     it cuts through the bar's top line. -->
<button
  type="button"
  class={["flex min-h-[3.5rem] min-w-0 flex-1 cursor-pointer touch-none flex-col items-center justify-end gap-0.5 px-0.5 pb-1.5 text-[0.79rem] leading-tight no-underline select-none [-webkit-touch-callout:none]", current ? "font-bold text-link" : "text-secondary"]}
  aria-current={current ? "page" : undefined}
  draggable="false"
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerCancel}
  onclick={onClick}
  oncontextmenu={(e) => e.preventDefault()}
>
  <span
    bind:this={circle}
    class={["-mt-7 flex size-[3.9rem] items-center justify-center rounded-full border-4 border-surface-1 text-white shadow-[0_3px_8px_rgb(0_0_0/28%)] transition-transform duration-150 motion-reduce:transition-none [&_svg]:size-[1.75rem] [&_svg]:stroke-[2.6]", current || open ? "bg-brand-3" : "bg-brand-2", open ? "rotate-45" : "rotate-0"]}
    ><Icon name="plus" /></span
  >
  <span class="max-w-full truncate">Juo</span>
</button>

{#if open}
  <!-- Under the tab bar, so the bar and the turned "+" stay bright: letting go there cancels. It is
       inside the bar's stacking context (a fixed z-20 nav), so it goes below the bar's background,
       which is the nav's ::before at z -1 (+layout.svelte), and still above the page. -->
  <div class="fixed inset-0 -z-10 bg-black/60 select-none" aria-hidden="true">
    <p
      class="absolute m-0 w-[17rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md bg-raised px-3 py-2 text-center text-fg shadow-[0_3px_10px_rgb(0_0_0/30%)]"
      style:left="{centre.x}px"
      style:top="{centre.y - RADIUS - SIZE / 2 - 64}px"
    >
      {#if !choices.length}
        Ei vielä pikavalintoja. Lisää suosikkeja Lisää juoma -sivulla.
      {:else if pointed}
        <b class="block truncate">{pointed.description}</b>
        <span class="text-sm text-secondary">{decimal1(pointed.standardDrinks)} ann. · päästä irti</span>
      {:else}
        Liu'uta juomaan ja päästä irti
      {/if}
    </p>
    {#each arc as s, i (s.key)}
      {@const pic = s.photo && !broken[s.photo] ? s.photo : null}
      <div
        class="absolute flex w-[4.9rem] -translate-x-1/2 flex-col items-center gap-1"
        style:left="{centre.x + s.dx}px"
        style:top="{centre.y + s.dy - SIZE / 2}px"
      >
        <!-- A photo sits on white, like the product cards' (white-backed bottles, dark mode too); a
             hovered one gets a ring instead of the brand fill. -->
        <span
          class={[
            "relative flex size-[46px] items-center justify-center rounded-full border text-xl shadow-[0_2px_6px_rgb(0_0_0/30%)] transition-transform duration-150 motion-reduce:transition-none",
            pic ? "bg-white text-black" : hovered === i ? "bg-brand-2 text-white" : "bg-raised text-fg",
            hovered === i ? "border-brand-2" : "border-line",
            pic && hovered === i ? "ring-2 ring-brand-2" : "",
          ]}
          style:transform={shown ? (hovered === i ? "scale(1.2)" : "none") : `translate(${-s.dx}px, ${-s.dy}px) scale(0.3)`}
        >
          {#if s.badge === null}<Icon name="repeat" />{:else}{s.badge}{/if}
          {#if pic}
            <img
              class="absolute inset-[5px] h-[calc(100%-10px)] w-[calc(100%-10px)] rounded-full bg-white object-contain"
              src={pic}
              alt=""
              decoding="async"
              width="160"
              height="192"
              onerror={() => (broken[pic] = true)}
            />
            {#if s.badge === null}
              <!-- Toista's photo keeps its meaning with a small repeat mark. -->
              <span class="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border-2 border-white bg-brand-2 text-white [&_svg]:size-3"><Icon name="repeat" /></span>
            {/if}
          {/if}
        </span>
        <span class="max-w-full truncate text-[0.72rem] leading-tight font-semibold text-white">{s.short}</span>
      </div>
    {/each}
  </div>
{/if}

<!-- Always there (empty), so screen readers hear what was logged. -->
<div class="pointer-events-none fixed inset-x-3 bottom-[calc(5rem+var(--inset-bottom))] z-30 flex justify-center" role="status">
  {#if note}
    <p class="notice pointer-events-auto m-0 max-w-full shadow-[0_3px_10px_rgb(0_0_0/25%)]">
      <span class="min-w-0 truncate">{note.text}</span>
      {#if note.undo}<button class="btn btn-sm ml-auto shrink-0" disabled={busy} onclick={undo}><Icon name="undo" /> Kumoa</button>{/if}
    </p>
  {/if}
</div>

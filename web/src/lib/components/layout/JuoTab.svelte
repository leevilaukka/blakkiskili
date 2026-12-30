<!--
  The phones' tab bar's Juo button. A tap opens Lisää juoma. Holding it opens an arc of quick
  drinks above it (the favourites and "Toista"), like a phone's fingerprint quick launch: slide the
  finger onto one and let go to log it now, or let go anywhere else to cancel. The note above the
  bar (#lib/components/layout/DrinkNote.svelte) then says what was logged, with Kumoa.
-->
<script lang="ts">
  import { fadeIn } from "#lib/ui/fadein.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount, untrack } from "svelte";
  import { fade } from "svelte/transition";
  import type { DrinkItem, FavoriteItem, LogDrinkRequest } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { keep } from "#lib/cache.ts";
  import { drinkNote, pendingNote, settleNote } from "#lib/drinks/drinknote.svelte.ts";
  import { decimal1 } from "#lib/format.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { haptic } from "#lib/app/miniapp.ts";
  import { logDrink } from "#lib/drinks/outbox.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import { reducedMotion, scrollToTop } from "#lib/ui/motion.ts";
  import { replay } from "#lib/ui/sparkle.ts";

  let { current }: { current: boolean } = $props();

  type Choice = { key: string; description: string; standardDrinks: number; badge: string | null; short: string; drink: LogDrinkRequest; photo: string | null };

  const HOLD_MS = 350;
  // Angles from straight up, nearest first: the top, then alternately left and right. Five, 32°
  // apart, leave room for each circle's caption and fit a 360px-wide phone.
  const SLOTS = [0, 32, -32, 64, -64];
  const RADIUS = 140; // px from the button's centre to the arc's circles
  const SIZE = 46; // a circle's diameter in px
  const HIT = 40; // how near a circle's centre the finger must be to pick it
  const BLEED_FROM = 100; // nearer than this, the brand colour starts seeping into a circle from the finger's side
  const MOVE_CANCEL = 12; // moving this far before the menu opens means it wasn't a hold
  const STAGGER_MS = 35; // each circle sets off this much after the one before it, nearest first

  // The "+" morphs into a tick after a quick drink and back: two strokes (lines 16 long, shown for
  // `len` of it by their dash), each placed by a start point and angle on the 24-unit icon grid.
  // The "+"'s across becomes the tick's long side and its upright the short one, both turning 45°.
  const PLUS = [
    { at: "5px, 12px", turn: 0, len: 14 },
    { at: "12px, 5px", turn: 90, len: 14 },
  ];
  const TICK = [
    { at: "9px, 17px", turn: -45, len: 15.56 },
    { at: "4px, 12px", turn: 45, len: 7.07 },
  ];

  let favorites = $state<FavoriteItem[]>([]);
  let last = $state<DrinkItem | null>(null);
  let open = $state(false);
  let hovered = $state<number | null>(null);
  let finger = $state<{ x: number; y: number } | null>(null); // while the arc is open
  let centre = $state({ x: 0, y: 0 });

  let circle: HTMLSpanElement;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let start: { x: number; y: number } | null = null;
  let swallowClick = false;
  let busy = $state(false); // a drink is being logged: a new hold waits
  let done = $state(false); // just logged: the "+" shows a tick for a moment
  let doneTimer: ReturnType<typeof setTimeout> | undefined;

  // An Alko product's photo, through our server (src/server/photos.ts); user-added products have none.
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
  // It logs the drink it names ("again"): "repeat" is the server's latest when it gets there, which may
  // be another by then (one waiting in the outbox, one logged in the bot meanwhile).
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
    return [{ key: "repeat", description: `Toista: ${last.description}`, standardDrinks: last.standardDrinks, badge: null, short: "Toista", drink: { kind: "again", drinkId: last.id }, photo: photoUrl(last.productId) }, ...favs];
  });

  // Circle centres on an arc above the button (at most 128° wide). `turn` is the same place as a
  // CSS rotation from straight up (clockwise, so a slot to the left is negative), for `orbit`.
  const arc = $derived(
    choices.map((c, i) => {
      const slot = SLOTS[i] ?? 0;
      const rad = ((90 + slot) * Math.PI) / 180;
      return { ...c, dx: RADIUS * Math.cos(rad), dy: -RADIUS * Math.sin(rad), turn: -slot };
    }),
  );
  const pointed = $derived(hovered === null ? null : (arc[hovered] ?? null));

  // How each circle takes the brand colour as the finger nears, from the side facing it; once
  // picked, it springs to full. A plain circle gets a soft disc (`blob`, clipped to the circle) that
  // seeps in from that edge and grows; a photo, whose only free space is the thin band around it,
  // gets an arc of that band (`dir` its middle, `spread` each half: `arc-fill` in app.css) that
  // widens around to a full ring. The blob keeps the same functions in every state, so it tweens.
  const tints = $derived(
    arc.map((s, i) => {
      const fx = finger ? finger.x - (centre.x + s.dx) : 0;
      const fy = finger ? finger.y - (centre.y + s.dy) : 0;
      const d = Math.hypot(fx, fy) || 1;
      const near = finger ? Math.min(1, Math.max(0, (BLEED_FROM - d) / (BLEED_FROM - HIT))) : 0;
      const reach = (SIZE / 2) * (1 - 0.4 * near); // from the edge, a little inwards as it grows
      const picked = hovered === i;
      return {
        blob: picked ? "translate(0px, 0px) scale(2.2)" : `translate(${((fx / d) * reach).toFixed(1)}px, ${((fy / d) * reach).toFixed(1)}px) scale(${(1.2 * near).toFixed(3)})`,
        dir: `${((Math.atan2(fx, -fy) * 180) / Math.PI).toFixed(1)}deg`,
        spread: `${picked ? 180 : (75 * near).toFixed(1)}deg`,
      };
    }),
  );

  async function refresh() {
    if (!session.me) return; // the frame of a session still loading: asked once it is in (below)
    await Promise.all([
      // kept for /log too (#lib/cache.ts), which then opens with them
      api.favorites().then((f) => (favorites = keep("favorites", f.favorites)), () => {}),
      api.lastDrink().then((r) => (last = keep("lastDrink", r.drink)), () => {}),
    ]);
  }

  // The bar is drawn before it is known who is signed in (the layout's loadingFrame), and until then
  // api.ts would send a local account's questions to the server. `session.me`, not `session.ready`:
  // a signed-in account's announcements come between the two.
  const owner = $derived(session.me ? (session.local ? "local" : "server") : null);
  $effect(() => {
    if (owner) untrack(() => void refresh());
  });

  onMount(() => {
    // The drink page and the note's Kumoa tell when they log or take one back, so "Toista" stays right.
    const changed = (e: Event) => (e as CustomEvent).detail !== "tab" && void refresh();
    window.addEventListener("kili:drinks", changed);
    return () => {
      window.removeEventListener("kili:drinks", changed);
      clearTimeout(holdTimer);
      clearTimeout(doneTimer);
    };
  });

  function openMenu() {
    const r = circle.getBoundingClientRect();
    centre = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    hovered = null;
    finger = null;
    open = true;
    swallowClick = true;
    haptic("light");
  }

  // `hovered` stays as it was, so a picked circle stays lit while the arc fades.
  function closeMenu() {
    open = false;
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 || busy || drinkNote.busy) return;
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
    finger = { x: e.clientX, y: e.clientY };
    let best: number | null = null;
    let bestDistance = HIT;
    arc.forEach((s, i) => {
      const d = Math.hypot(e.clientX - (centre.x + s.dx), e.clientY - (centre.y + s.dy));
      if (d < bestDistance) [best, bestDistance] = [i, d];
    });
    if (best !== hovered && best !== null) haptic("selection");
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
    // tapped again on its own page: back to the top, as the other tabs do
    if (page.url.pathname === "/log") scrollToTop();
    else void goto("/log");
  }

  async function logChoice(c: Choice) {
    busy = true;
    const label = c.description.replace(/^Toista: /, "");
    // Shown and ticked on the release, before the server answers; the answer settles the note.
    const note = pendingNote(fill(T.parts.note.added, { drink: label }));
    haptic("success");
    // The button squashes and springs back with a tick in place of the "+".
    done = true;
    clearTimeout(doneTimer);
    doneTimer = setTimeout(() => (done = false), 900);
    replay(circle, "animate-pop");
    try {
      const result = await logDrink(c.drink, label, c.standardDrinks);
      if (result.queued) {
        settleNote(note, fill(T.parts.note.queued, { drink: result.queued.label }), { undo: true, queued: { key: result.queued.key, label: result.queued.label } });
        return;
      }
      settleNote(note, fill(T.parts.note.added, { drink: result.drink.description }), { undo: true, drink: result.drink });
      last = result.drink;
      window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "tab" }));
    } catch (e) {
      haptic("error");
      done = false;
      settleNote(note, errorText(e), { error: true });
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
    class={["-mt-7 flex size-[3.9rem] items-center justify-center rounded-full border-4 border-surface-1 text-white shadow-[0_3px_8px_rgb(0_0_0/28%)] transition-transform duration-[400ms] ease-spring [&_svg]:size-[1.75rem] [&_svg]:stroke-[2.6]", current || open ? "bg-brand-3" : "bg-brand-2", open ? "rotate-45" : "rotate-0"]}
    ><svg class="inline-block flex-none fill-none stroke-current [stroke-linecap:round]" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {#each done ? TICK : PLUS as s, i (i)}
        <line
          x2="16"
          class="origin-top-left transition-[transform,stroke-dasharray] duration-[450ms] ease-spring [transform-box:view-box]"
          style:transform="translate({s.at}) rotate({s.turn}deg)"
          style:stroke-dasharray="{s.len} 40"
        />
      {/each}
    </svg></span
  >
  <span class="max-w-full truncate">{T.parts.juo.tab}</span>
</button>

{#if open}
  <!-- Under the tab bar, so the bar and the turned "+" stay bright: letting go there cancels. It is
       inside the bar's stacking context (a fixed z-20 nav), so it goes below the bar's background,
       which is the nav's ::before at z -1 (+layout.svelte), and still above the page. The circles
       start at the button's centre, behind the bar and the "+", and fan out along the arc (orbit,
       animate-fan-out in app.css) one after another, settling with a spring. -->
  <div class="fixed inset-0 -z-10 animate-fade-in bg-black/60 select-none" aria-hidden="true" out:fade={{ duration: reducedMotion() ? 0 : 140 }}>
    <div class="absolute" style:left="{centre.x}px" style:top="{centre.y - RADIUS - SIZE / 2 - 64}px">
      <p
        class="m-0 w-[17rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-rise-in rounded-md bg-raised px-3 py-2 text-center text-fg shadow-[0_3px_10px_rgb(0_0_0/30%)]"
        style:animation-delay="120ms"
      >
        {#if !session.me}
          {T.layout.loading}
        {:else if !choices.length}
          {T.parts.juo.no_choices}
        {:else if pointed}
          <b class="block truncate">{pointed.description}</b>
          <span class="text-sm text-secondary">{fill(T.parts.juo.let_go, { n: decimal1(pointed.standardDrinks) })}</span>
        {:else}
          {T.parts.juo.slide}
        {/if}
      </p>
    </div>
    {#each arc as s, i (s.key)}
      {@const pic = s.photo && !broken[s.photo] ? s.photo : null}
      <!-- A point at the button's centre, turned out onto the arc; the circle's centre sits on it. -->
      <div
        class="absolute size-0 orbit animate-fan-out"
        style:left="{centre.x}px"
        style:top="{centre.y}px"
        style:--a="{s.turn}deg"
        style:--r="{RADIUS}px"
        style:animation-delay="{i * STAGGER_MS}ms"
      >
        <div class="absolute top-0 left-0 flex w-[4.9rem] -translate-x-1/2 -translate-y-[23px] flex-col items-center gap-1">
          <!-- A photo sits on white, like the product cards' (white-backed bottles, dark mode too); its
               colour blob shows only in the band around it, so a hovered one gets a ring instead of
               the brand fill. -->
          <span
            class={[
              "relative flex size-[46px] items-center justify-center rounded-full border bg-clip-padding text-xl shadow-[0_2px_6px_rgb(0_0_0/30%)] transition-transform duration-[400ms] ease-spring",
              hovered === i ? "scale-[1.2]" : "scale-100",
              pic ? "bg-white text-black" : hovered === i ? "bg-raised text-white" : "bg-raised text-fg",
              hovered === i ? "border-brand-2" : "border-line",
            ]}
          >
            <!-- Following the finger the colour eases briefly; picked, it snaps with the spring. It
                 covers the border too (-inset-px) and the circle's own fill stops inside the border
                 (bg-clip-padding): a colour edge just inside the border would leave a thin seam of
                 the fill around a picked circle. -->
            {#if pic}
              <span
                class={["absolute -inset-px rounded-full arc-fill", hovered === i ? "duration-300 ease-spring" : "duration-100 ease-out"]}
                style:--dir={tints[i]?.dir}
                style:--spread={tints[i]?.spread}
              ></span>
            {:else}
              <!-- Clipped apart from the circle, so Toista's repeat mark can stick out of it. -->
              <span class="absolute -inset-px overflow-hidden rounded-full">
                <span
                  class={[
                    "absolute inset-0 rounded-full bg-[radial-gradient(circle_closest-side,var(--color-brand-2)_55%,transparent)] transition-transform",
                    hovered === i ? "duration-300 ease-spring" : "duration-100 ease-out",
                  ]}
                  style:transform={tints[i]?.blob}
                ></span>
              </span>
            {/if}
            <span class="relative flex">{#if s.badge === null}<Icon name="repeat" />{:else}{s.badge}{/if}</span>
            {#if pic}
              <img
                class="absolute inset-[5px] h-[calc(100%-10px)] w-[calc(100%-10px)] rounded-full bg-white object-contain"
                src={pic}
                alt=""
                decoding="async"
                width="160"
                height="192"
                onerror={() => (broken[pic] = true)}
                use:fadeIn
              />
              {#if s.badge === null}
                <!-- Toista's photo keeps its meaning with a small repeat mark. -->
                <span class="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border-2 border-white bg-brand-2 text-white [&_svg]:size-3"><Icon name="repeat" /></span>
              {/if}
            {/if}
          </span>
          <span class="max-w-full truncate text-[0.72rem] leading-tight font-semibold text-white">{s.short}</span>
        </div>
      </div>
    {/each}
  </div>
{/if}


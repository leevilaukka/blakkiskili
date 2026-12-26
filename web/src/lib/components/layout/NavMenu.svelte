<!--
  A menu of pages behind a button of the header or the phones' tab bar. Minä is one in each: the
  account's own pages (`placement="header"`, a dropdown; `"last-tab"`, pills rising from the tab).
  Ryhmät on phones is another (`"tab"`, GroupsTab.svelte): it has a page of its own (`href`), so a tap
  opens that and only holding opens the menu.
  A list of links that a button shows, not an ARIA menu: Tab goes through it. It closes with a tap
  beside it, Esc, Android's back (CloseWatcher), the focus leaving it, or picking something; the
  layout owns `open`, so Telegram's back button and a page change close it too.
  Holding the button opens it, as Juo's: slide to a row and let go to pick it; letting go on the
  button leaves the menu open, anywhere else closes it.
-->
<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { fade } from "svelte/transition";
  import type { GroupSummary } from "#shared/api.ts";
  import GroupAvatar from "#lib/components/groups/GroupAvatar.svelte";
  import Icon, { type IconName } from "#lib/components/ui/Icon.svelte";
  import { onDestroy } from "svelte";
  import { haptic } from "#lib/app/miniapp.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";
  import { T } from "#lib/i18n.svelte.ts";

  /** A row: with an icon, or a group's photo. */
  type Item = { href: string; label: string; shortcut?: string } & ({ icon: IconName; group?: undefined } | { group: GroupSummary });
  let {
    name,
    placement,
    label,
    icon,
    href,
    active,
    shortcut,
    open,
    items,
    current,
    class: classes,
    onpress,
    onopen,
    onclose,
    onpick,
    onsignout,
  }: {
    /** Tells the menus apart in the page (ids). */
    name: string;
    placement: "header" | "tab" | "last-tab";
    label: string;
    icon: IconName;
    /** The button's own page, which a tap opens; without one a tap opens the menu. */
    href?: string;
    /** One of its pages is open. */
    active: boolean;
    shortcut?: string;
    open: boolean;
    items: Item[];
    /** Whether a page is the one open now. */
    current: (href: string) => boolean;
    /** The button's classes: the header's or a tab's. */
    class: ClassValue;
    /** A finger or the mouse went down on the button: time to get the rows ready. */
    onpress?: () => void;
    onopen: () => void;
    onclose: () => void;
    onpick?: (e: MouseEvent, href: string) => void;
    /** Offers signing out as the last row (the header's menu only). */
    onsignout?: () => void;
  } = $props();

  let root: HTMLDivElement;
  let button: HTMLButtonElement;
  let own = $state<HTMLAnchorElement>();
  let panel = $state<HTMLDivElement>();
  const id = $derived(`nav-menu-${name}-${placement}`);
  const tabs = $derived(placement !== "header");
  const PITCH = 54; // px from one pill to the next (46 and its py-1)
  const STAGGER_MS = 35; // phones: each pill sets off this much after the one below it, as Juo's circles
  // Phones: pills straight on the dimmed page, as Juo's circles. The link is taller than its pill
  // (py-1), so a finger sliding from one to the next is always on one of them.
  // Wide screens: a compact dropdown whose rows hover as the header's buttons.
  const row = $derived([
    "group flex w-full cursor-pointer items-center border-0 bg-transparent text-left text-base text-fg no-underline select-none [-webkit-touch-callout:none]",
    tabs ? "pointer-events-auto py-1" : "gap-2.5 rounded-sm px-2.5 py-2 transition-colors duration-150 hover:bg-surface-2 data-pointed:bg-surface-2",
  ]);
  // As tall as Juo's circles, with their border, shadow and spring; `isolate` keeps the seeping
  // colour (`tints`) between the pill's fill and its text.
  const pill = (lit: boolean, photo: boolean) => [
    photo ? "pl-1.25" : "pl-3.5",
    placement === "tab" ? "origin-center" : "origin-right",
    "relative isolate flex h-[46px] w-full items-center gap-2.5 rounded-full border bg-raised bg-clip-padding pr-5 shadow-[0_2px_6px_rgb(0_0_0/30%)] transition-[scale,border-color,color] duration-[400ms] ease-spring group-active:scale-[0.97] group-data-pointed:scale-[1.1] group-data-pointed:border-brand-2 group-data-pointed:text-white [&_svg]:size-[1.35rem]",
    lit ? "border-link text-link" : "border-line text-fg",
  ];
  const plainIcon = (lit: boolean) => ["flex shrink-0 [&_svg]:size-[1.2rem]", lit ? "text-link" : "text-secondary group-hover:text-fg"];

  type Watcher = { onclose: (() => void) | null; destroy(): void };

  $effect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      // the dimming behind the phones' menu is inside `root` but beside the menu
      const at = e.target as Node;
      if (!button.contains(at) && !panel?.contains(at)) onclose();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onclose();
      button.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    const Watch = (window as Window & { CloseWatcher?: new () => Watcher }).CloseWatcher;
    const watcher = Watch ? new Watch() : null;
    if (watcher) watcher.onclose = () => onclose();
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      watcher?.destroy();
    };
  });

  const HOLD_MS = 350; // as Juo's
  const MOVE_CANCEL = 12; // px moved before the menu opens: it wasn't a hold
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let start: { x: number; y: number } | null = null;
  let held = $state(false); // open under the finger that holds
  let pointed = $state<HTMLElement | null>(null); // the row under it
  const BLEED_FROM = 60; // px: nearer than this, the brand colour starts seeping into a pill from the finger's side
  let tints = $state<Record<string, string>>({}); // each pill's colour blob, as a transform
  let swallowClick = false; // the release after a hold is also a click on the button
  onDestroy(() => clearTimeout(holdTimer));

  function onPointerDown(e: PointerEvent) {
    swallowClick = false;
    if (e.button !== 0 || open) return;
    onpress?.();
    start = { x: e.clientX, y: e.clientY };
    button.setPointerCapture(e.pointerId); // its moves keep coming after it leaves the button
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      if (!items.length) return; // nothing to offer: the release is a tap
      held = true;
      swallowClick = true;
      haptic("light");
      onopen();
    }, HOLD_MS);
  }
  function onPointerMove(e: PointerEvent) {
    if (!start) return;
    if (!held) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_CANCEL) clearTimeout(holdTimer);
      return;
    }
    const at = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-row]") ?? null;
    const row = at && panel?.contains(at) ? at : null;
    if (row && row !== pointed) haptic("selection");
    pointed = row;
    if (tabs) seep(e.clientX, e.clientY);
  }
  /** Juo's tint for a pill: a soft disc at its point nearest the finger, growing as it nears, over all of it once picked (the others then stay clean: they are too close by). */
  function seep(x: number, y: number) {
    for (const el of panel?.querySelectorAll<HTMLElement>("a[data-row]") ?? []) {
      const box = el.getBoundingClientRect();
      const [cx, cy] = [Math.min(Math.max(x, box.left), box.right), Math.min(Math.max(y, box.top), box.bottom)];
      const near = pointed ? 0 : Math.max(0, 1 - Math.hypot(x - cx, y - cy) / BLEED_FROM);
      const scale = el === pointed ? 16 : 1.2 * near;
      tints[el.getAttribute("href")!] = `translate(${(cx - box.left).toFixed(1)}px, ${(cy - box.top).toFixed(1)}px) scale(${scale.toFixed(3)})`;
    }
  }
  function endHold() {
    clearTimeout(holdTimer);
    start = null;
    held = false;
    pointed = null;
    tints = {};
  }
  function onPointerUp(e: PointerEvent) {
    const [was, row] = [held, pointed];
    endHold();
    if (!was || !open) return;
    if (row) row.click();
    else if (!button.contains(document.elementFromPoint(e.clientX, e.clientY))) onclose();
  }
  function onPointerCancel() {
    if (held) onclose();
    endHold();
  }
  function onClick() {
    if (swallowClick) swallowClick = false;
    else if (open) onclose();
    else if (own) own.click(); // through a link, so it counts as one (the tab's scroll place, Telegram's back)
    else onopen();
  }

  // Safari gives a clicked button no focus (relatedTarget null): only a move to something else counts.
  function onFocusOut(e: FocusEvent) {
    if (open && e.relatedTarget && !root.contains(e.relatedTarget as Node)) onclose();
  }
</script>

<div bind:this={root} class={tabs ? ["flex min-w-0 flex-1", placement === "tab" && "relative"] : "relative max-[40rem]:hidden"} onfocusout={onFocusOut}>
  <button
    bind:this={button}
    type="button"
    class={[classes, "touch-none select-none [-webkit-touch-callout:none]"]}
    aria-expanded={href ? undefined : open}
    aria-controls={open ? id : undefined}
    aria-keyshortcuts={shortcut}
    aria-current={active ? "page" : undefined}
    draggable="false"
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerCancel}
    onclick={onClick}
    oncontextmenu={(e) => e.preventDefault()}
  >
    {#if tabs}
      <span class={["flex", active && "animate-hop"]}><Icon name={icon} /></span><span class="max-w-full truncate">{label}</span>
    {:else}
      <span>{label}</span><Icon name={icon} />
    {/if}
  </button>
  {#if href}
    <!-- the button's page; a button in front, since a webview shows its own menu for a held link (JuoTab) -->
    <a bind:this={own} class="hidden" {href} tabindex="-1" aria-hidden="true" onclick={(e) => onpick?.(e, href)}>{label}</a>
  {/if}

  {#if open}
    {#if tabs}
      <!-- Under the bar (its background is its ::before at z -1) and over the page, as Juo's arc: a tap here only closes. -->
      <div class="fixed inset-0 -z-10 animate-fade-in touch-none bg-black/60" aria-hidden="true" out:fade={{ duration: reducedMotion() ? 0 : 120 }}></div>
    {/if}
    <div
      bind:this={panel}
      {id}
      class={[
        "absolute w-max text-fg",
        // on phones the pills rise from behind the bar (its background is at z -1, the dimming at -10),
        // clear of Juo's raised circle; a tap between or beside the pills reaches the dimming
        tabs
          ? [
              "pointer-events-none bottom-[calc(100%+1.5rem)] -z-5",
              // over its own tab, the fourth of five (30vw from its middle to the edge, with room for a picked pill to grow), or in the corner
              placement === "tab" ? "left-1/2 max-w-[calc(60vw-2.25rem)] min-w-[9rem] -translate-x-1/2" : "right-[calc(0.5rem+var(--inset-right))] max-w-[calc(100vw-1rem)]",
            ]
          : "top-[calc(100%+0.4rem)] right-0 min-w-[12rem] origin-top-right animate-rise-in overflow-hidden rounded-md border border-line bg-surface-1 p-1 shadow-[0_6px_24px_rgb(0_0_0/22%)]",
      ]}
      out:fade={{ duration: reducedMotion() ? 0 : 120 }}
    >
      <ul class="m-0 list-none p-0">
        {#each items as item, i (item.href)}
          <li class={["m-0", tabs && ["animate-fan-up", placement === "tab" ? "origin-bottom" : "origin-[calc(100%-1.8rem)_100%]"]]} style:--from={tabs ? `${(items.length - i) * PITCH}px` : undefined} style:animation-delay={tabs ? `${(items.length - 1 - i) * STAGGER_MS}ms` : undefined}>
            <a
              data-row
              data-pointed={pointed?.getAttribute("href") === item.href || undefined}
              class={[row, current(item.href) && "font-bold text-link"]}
              href={item.href}
              aria-current={current(item.href) ? "page" : undefined}
              aria-keyshortcuts={item.shortcut}
              draggable="false"
              onclick={(e) => {
                onpick?.(e, item.href);
                onclose();
              }}>
              {#if tabs}
                <span class={pill(current(item.href), !!item.group)}>
                  <span class="absolute -inset-px -z-1 overflow-hidden rounded-full" aria-hidden="true">
                    <span
                      class={["absolute -top-5 -left-5 size-10 rounded-full bg-[radial-gradient(circle_closest-side,var(--color-brand-2)_55%,transparent)] transition-transform", pointed?.getAttribute("href") === item.href ? "duration-300 ease-out" : "duration-100 ease-out"]}
                      style:transform={tints[item.href] ?? "scale(0)"}
                    ></span>
                  </span>
                  {#if item.group}<GroupAvatar group={item.group} pill />{:else}<Icon name={item.icon} />{/if}
                  <span class="min-w-0 truncate">{item.label}</span>
                </span>
              {:else}
                {#if !item.group}<span class={plainIcon(current(item.href))}><Icon name={item.icon} /></span>{/if} {item.label}
              {/if}</a
            >
          </li>
        {/each}
        {#if onsignout && !tabs}
          <li class="m-0 -mx-1 mt-1 border-t border-line-soft px-1 pt-1">
            <button
              type="button"
              data-row
              data-pointed={(pointed !== null && !pointed.hasAttribute("href")) || undefined}
              class={row}
              onclick={() => {
                onclose();
                onsignout();
              }}><span class={plainIcon(false)}><Icon name="logout" /></span> {T.layout.sign_out}</button
            >
          </li>
        {/if}
      </ul>
    </div>
  {/if}
</div>

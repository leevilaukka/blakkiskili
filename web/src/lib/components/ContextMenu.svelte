<!--
  A right click's menu, as the desktop's own: at the cursor (left or up from it where there is no
  room), or under the button that opens it (`anchor`), nothing dimmed, one row lit at a time by the mouse or the arrow keys. It closes with a press
  beside it, its button again, Esc, Tab, a scroll, a resize or the window losing focus. A right button held down can
  slide to a row and let go on it. Touch gets a Sheet instead (SwipeRow's onmenu says which).
-->
<script module lang="ts">
  import type { IconName } from "./Icon.svelte";

  /** Where to open; from the keyboard (the menu key, Shift+F10) the first row is lit at once. */
  export interface MenuPoint {
    x: number;
    y: number;
    keyboard: boolean;
    /** The button it belongs to: it opens under this, their right edges in line, or above it. */
    anchor?: HTMLElement;
  }
  export interface MenuItem {
    icon: IconName;
    iconClass?: string;
    label: string;
    /** Red, and set apart from the rows above it. */
    danger?: boolean;
    run: () => void;
  }
</script>

<script lang="ts">
  import Icon from "./Icon.svelte";

  let { at, items, label, onclose }: { at: MenuPoint | null; items: MenuItem[]; label: string; onclose: () => void } = $props();

  const EDGE = 8; // px kept clear of the window's edges
  const GAP = 4; // px between a button and its menu
  const DRAG = 10; // px the held right button must go before letting go picks a row

  let menu = $state<HTMLDivElement>();
  let x = $state(0);
  let y = $state(0);
  let before: HTMLElement | null = null; // had the focus, and gets it back
  let opening = false; // the press that opened it may still be down

  const rows = () => [...(menu?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];

  $effect(() => {
    if (!at || !menu) return;
    const el = menu;
    // the top layer, over the header and out of the cards' clipping; older browsers have its z-index
    if (el.showPopover && !el.matches(":popover-open")) el.showPopover();
    const place = (from: number, size: number, room: number) => Math.max(EDGE, from + size + EDGE <= room ? from : Math.min(from - size, room - size - EDGE));
    const root = document.documentElement; // without the scrollbar
    const anchor = at.anchor;
    if (anchor) {
      const box = anchor.getBoundingClientRect();
      const under = box.bottom + GAP;
      x = Math.max(EDGE, box.right - el.offsetWidth);
      y = under + el.offsetHeight + EDGE <= root.clientHeight ? under : Math.max(EDGE, box.top - GAP - el.offsetHeight);
    } else {
      x = place(at.x, el.offsetWidth, root.clientWidth);
      y = place(at.y, el.offsetHeight, root.clientHeight);
    }
    opening = !at.keyboard && !anchor;
    const active = document.activeElement;
    if (anchor) before = anchor; // Safari doesn't focus a clicked button
    else if (!el.contains(active)) before = active instanceof HTMLElement && active !== document.body ? active : null;
    (at.keyboard ? (rows()[0] ?? el) : el).focus({ preventScroll: true });

    const press = (e: PointerEvent) => {
      opening = false;
      // a press on its own button is left to that button's click, which closes it
      if (!el.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onclose();
    };
    const scrolled = (e: Event) => {
      if (!el.contains(e.target as Node)) onclose();
    };
    const away = () => onclose();
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", away);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("blur", away);
    };
  });

  function close() {
    before?.focus({ preventScroll: true });
    before = null;
    onclose();
  }

  function pick(item: MenuItem) {
    close(); // first, so a sheet the row opens gives the focus back to where it was
    item.run();
  }

  function key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.repeat && e.key === "Enter") e.preventDefault(); // still held from opening it: picks nothing
    e.stopPropagation(); // not the page's shortcuts; Enter and Space still press the lit row
    const all = rows();
    const i = all.indexOf(document.activeElement as HTMLElement);
    let to: number;
    if (e.key === "ArrowDown") to = (i + 1) % all.length;
    else if (e.key === "ArrowUp") to = i <= 0 ? all.length - 1 : i - 1;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = all.length - 1;
    else {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      e.preventDefault();
      return close();
    }
    e.preventDefault();
    all[to]?.focus({ preventScroll: true });
  }

  function release(e: PointerEvent, item: MenuItem) {
    if (e.button !== 2 || !opening || !at || Math.hypot(e.clientX - at.x, e.clientY - at.y) < DRAG) return;
    pick(item);
  }
</script>

{#if at}
  <div
    bind:this={menu}
    popover="manual"
    role="menu"
    tabindex="-1"
    aria-label={label}
    class="fixed top-(--y) right-auto bottom-auto left-(--x) z-50 m-0 max-h-[calc(100vh-1rem)] w-max max-w-[calc(100vw-1rem)] min-w-[12rem] animate-fade-in overflow-y-auto rounded-md border border-line bg-surface-1 p-1 text-fg shadow-[0_6px_24px_rgb(0_0_0/22%)] outline-none select-none"
    style:--x="{x}px"
    style:--y="{y}px"
    oncontextmenu={(e) => e.preventDefault()}
  >
    {#each items as item (item.label)}
      {#if item.danger}<div class="-mx-1 my-1 border-t border-line-soft" role="separator"></div>{/if}
      <!-- the lit row is the focused one, whether the mouse or a key moved there -->
      <button
        type="button"
        role="menuitem"
        tabindex="-1"
        class={["flex w-full cursor-default items-center gap-2.5 rounded-sm border-0 bg-transparent px-2.5 py-1.5 text-left text-base outline-none focus:bg-surface-2 [&_svg]:size-[1.2rem]", item.danger ? "text-danger" : "text-fg"]}
        onpointermove={(e) => e.currentTarget !== document.activeElement && e.currentTarget.focus({ preventScroll: true })}
        onpointerleave={() => menu?.focus({ preventScroll: true })}
        onpointerup={(e) => release(e, item)}
        onclick={() => pick(item)}
      >
        <Icon name={item.icon} class={item.iconClass ?? (item.danger ? "" : "text-secondary")} />
        {item.label}
      </button>
    {/each}
  </div>
{/if}

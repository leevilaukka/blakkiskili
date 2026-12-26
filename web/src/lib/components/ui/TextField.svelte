<script lang="ts">
  import { dayAndTime, readDate, readTime, showDate, showTime } from "#lib/ui/fidate.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { intlLocale, lang, T } from "#lib/i18n.svelte.ts";

  // A date or a time typed in the site's language's format; dates also have a calendar (Monday
  // first, the site's language), because the browser's own picker follows the browser's language. `value` is an ISO day
  // or "HH:MM" ("" while empty); `min` and `max` are ISO days and only apply to dates.
  let {
    kind,
    value = $bindable(""),
    min,
    max,
    label,
    inline = false,
    onchange,
  }: { kind: "date" | "time"; value?: string; min?: string; max?: string; label: string; /** The calendar opens in the page's flow, not over it: in a sheet, which would cut it off. */ inline?: boolean; onchange?: (value: string) => void } = $props();

  let text = $state("");
  let invalid = $state(false);
  let shown = ""; // what `text` was last made from, so typing isn't overwritten

  // Follow changes from outside (a range button, a reset).
  $effect(() => {
    if (value !== shown) {
      shown = value;
      text = kind === "date" ? showDate(value, lang.current) : showTime(value, lang.current);
      invalid = false;
    }
  });

  function set(iso: string) {
    shown = iso;
    value = iso;
    text = kind === "date" ? showDate(iso, lang.current) : showTime(iso, lang.current);
    invalid = false;
    onchange?.(iso);
  }

  function commit() {
    const read = text.trim() === "" ? "" : kind === "date" ? readDate(text) : readTime(text);
    invalid = read === null || (kind === "date" && !!read && isOut(read));
    if (!invalid) set(read ?? "");
  }

  const isOut = (iso: string) => (!!min && iso < min) || (!!max && iso > max);

  // ---- calendar ----
  const pad = (n: number) => String(n).padStart(2, "0");
  const monthName = $derived(new Intl.DateTimeFormat(intlLocale(), { month: "long", year: "numeric" }));
  let open = $state(false);
  let year = $state(0);
  let month = $state(0); // 0-11
  let root: HTMLElement | undefined;

  function toggle() {
    open = !open;
    if (!open) return;
    const [y, m] = (value || max || dayAndTime(Date.now()).day).split("-").map(Number);
    year = y!;
    month = m! - 1;
  }

  function step(by: number) {
    const d = new Date(year, month + by, 1);
    year = d.getFullYear();
    month = d.getMonth();
  }

  const today = $derived(dayAndTime(Date.now()).day);
  // Blank cells up to the first weekday, then the days.
  const cells = $derived.by(() => {
    const lead = (new Date(year, month, 1).getDay() + 6) % 7;
    const count = new Date(year, month + 1, 0).getDate();
    return [...Array<null>(lead).fill(null), ...Array.from({ length: count }, (_, i) => `${year}-${pad(month + 1)}-${pad(i + 1)}`)];
  });
  // Months with no selectable day can't be stepped to.
  const prevOut = $derived(!!min && `${year}-${pad(month + 1)}-01` <= min);
  const nextOut = $derived(!!max && `${year}-${pad(month + 1)}-${pad(new Date(year, month + 1, 0).getDate())}` >= max);

  function pick(iso: string) {
    set(iso);
    open = false;
  }
</script>

<svelte:window
  onclick={(e) => {
    if (open && root && !root.contains(e.target as Node)) open = false;
  }}
  onkeydown={(e) => {
    if (open && e.key === "Escape") open = false;
  }}
/>

<span class="relative block" bind:this={root}>
  <input
    type="text"
    inputmode="numeric"
    placeholder={kind === "date" ? T.common.field.date_placeholder : T.common.field.time_placeholder}
    autocomplete="off"
    aria-label={label}
    aria-invalid={invalid}
    class={[invalid && "border-danger", kind === "date" && "pr-10"]}
    bind:value={text}
    onchange={commit}
    onkeydown={(e) => e.key === "Enter" && commit()}
  />
  {#if kind === "date"}
    <button
      type="button"
      class="absolute top-0 right-0 grid h-[38px] w-[2.4rem] pointer-coarse:h-[44px] place-items-center bg-transparent text-secondary hover:text-fg"
      aria-label={T.common.field.open_calendar}
      aria-expanded={open}
      onclick={toggle}><Icon name="calendar" /></button
    >
    {#if open}
      <div
        class={[
          "rounded-md border border-line bg-surface-1 p-2.5 text-fg",
          inline ? "mt-1.5 max-w-[17rem]" : "absolute top-[calc(100%+0.3rem)] left-0 z-20 w-[17rem] max-w-[calc(100vw-2rem)] shadow-[0_8px_24px_rgb(0_0_0/0.35)]",
        ]}
        role="dialog"
        aria-label={T.common.field.calendar}
      >
        <div class="mb-1.5 flex items-center justify-between capitalize">
          <button type="button" class="btn btn-ghost btn-sm btn-icon" aria-label={T.common.field.prev_month} disabled={prevOut} onclick={() => step(-1)}><Icon name="chevronLeft" /></button>
          <strong>{monthName.format(new Date(year, month, 1))}</strong>
          <button type="button" class="btn btn-ghost btn-sm btn-icon" aria-label={T.common.field.next_month} disabled={nextOut} onclick={() => step(1)}><Icon name="chevronRight" /></button>
        </div>
        <div class="grid grid-cols-7 gap-[2px] text-center">
          {#each T.common.field.weekdays as w}<span class="py-0.75 text-[0.8rem] text-muted">{w}</span>{/each}
          {#each cells as iso}
            {#if iso}
              <button
                type="button"
                class={[
                  "aspect-square rounded-sm border tabular-nums disabled:cursor-default disabled:text-muted disabled:opacity-40",
                  iso === today ? "border-line" : "border-transparent",
                  iso === value ? "bg-brand-2 text-white" : "bg-transparent text-fg hover:enabled:bg-surface-2",
                ]}
                disabled={isOut(iso)}
                aria-pressed={iso === value}
                onclick={() => pick(iso)}>{Number(iso.slice(8))}</button
              >
            {:else}
              <span></span>
            {/if}
          {/each}
        </div>
        <div class="mt-2 flex justify-between">
          <button type="button" class="btn btn-sm" disabled={isOut(today)} onclick={() => pick(today)}>{T.common.field.today}</button>
          {#if value}<button type="button" class="btn btn-ghost btn-sm" onclick={() => pick("")}>{T.common.field.clear}</button>{/if}
        </div>
      </div>
    {/if}
  {/if}
</span>

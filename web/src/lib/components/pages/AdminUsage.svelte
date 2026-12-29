<script lang="ts">
  // The admin page's usage tab: the most logged drinks, the commands, the sign-in methods and the largest drink counts.
  import type { AdminView } from "#shared/api.ts";
  import { percent, PLATFORMS, plural, ROW } from "#lib/admin-parts.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";

  /** `drinksWindow` is the page's, so it stays when the tab is changed. */
  let { view, drinksWindow = $bindable() }: { view: AdminView; drinksWindow: "last30" | "total" } = $props();

  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const topDrinks = $derived(view.bot.topDrinks[drinksWindow]);
</script>

<section class="card">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h2 class="m-0">{T.admin.top_drinks.title}</h2>
    <div class="flex gap-1" role="group" aria-label={T.admin.top_drinks.period}>
      <button class={["btn btn-sm", drinksWindow === "last30" ? "btn-primary" : "btn-ghost"]} aria-pressed={drinksWindow === "last30"} onclick={() => (drinksWindow = "last30")}>{T.admin.top_drinks.last30}</button>
      <button class={["btn btn-sm", drinksWindow === "total" ? "btn-primary" : "btn-ghost"]} aria-pressed={drinksWindow === "total"} onclick={() => (drinksWindow = "total")}>{T.admin.top_drinks.total}</button>
    </div>
  </div>
  <p class="text-[0.9rem] text-secondary">{fill(T.admin.top_drinks.text, { n: view.bot.topDrinks.minAccounts })}</p>
  {#if topDrinks.length}
    <ol class="grid gap-x-6 md:grid-cols-2">
      {#each topDrinks as d, i (d.name)}
        <li class={[ROW, "items-center"]}>
          <span class="flex min-w-0 gap-2"><span class="text-muted tabular-nums">{i + 1}.</span><span class="wrap-anywhere">{d.name}</span></span>
          <span class="flex-none text-right tabular-nums"><strong>{n.format(d.drinks)}</strong> <span class="text-[0.9rem] text-secondary">· {plural(d.accounts, T.admin.top_drinks.accounts)}</span></span>
        </li>
      {/each}
    </ol>
  {:else}
    <p class="text-secondary">{T.admin.top_drinks.none}</p>
  {/if}
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.commands.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.commands.text}</p>
  {#if view.bot.commandUsage.length}
    <ol class="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
      {#each view.bot.commandUsage as command (command.name)}
        <li class={[ROW, "items-center"]}>
          <code>/{command.name}</code>
          <strong class="tabular-nums">{n.format(command.count)}</strong>
        </li>
      {/each}
    </ol>
  {:else}
    <p class="text-secondary">{T.admin.commands.none}</p>
  {/if}
</section>

<div class="grid gap-4 md:grid-cols-2">
  <section class="card">
    <h2 class="flex items-center gap-2">{T.admin.logins.title}</h2>
    <p class="text-[0.9rem] text-secondary">{T.admin.logins.text}</p>
    {#if view.bot.identityPlatforms.length}
      <ul>
        {#each view.bot.identityPlatforms as p (p.platform)}
          <li class={[ROW, "items-center"]}>
            <span class="grid min-w-0 gap-0.5">
              <span>{PLATFORMS[p.platform] ?? p.platform}</span>
              <span class="text-[0.9rem] text-secondary tabular-nums">{fill(T.admin.logins.details, { only: n.format(p.only), web: n.format(p.web30) })}</span>
            </span>
            <span class="flex-none text-right tabular-nums"
              ><strong>{n.format(p.count)}</strong>{#if view.bot.users}{" "}<span class="text-[0.9rem] text-secondary">· {percent(p.count / view.bot.users)}</span>{/if}</span
            >
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-secondary">{T.admin.logins.none}</p>
    {/if}
  </section>
  <section class="card">
    <h2 class="flex items-center gap-2">{T.admin.top.title}</h2>
    <p class="text-secondary">{T.admin.top.text}</p>
    {#if view.bot.top.length}
      <ol>
        {#each view.bot.top as value, i (i)}
          <li class="grid grid-cols-[2rem_1fr] gap-2 border-t border-line-soft py-1.25 first:border-t-0">
            <span class="text-muted tabular-nums">{i + 1}.</span><span class="tabular-nums">{n.format(value)}</span>
          </li>
        {/each}
      </ol>
    {:else}
      <p class="text-secondary">{T.admin.top.none}</p>
    {/if}
  </section>
</div>

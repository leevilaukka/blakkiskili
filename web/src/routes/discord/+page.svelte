<script lang="ts">
  // The Discord Activity: the event screen of this Discord server's group, shown
  // in a voice channel. Discord serves this page from https://<application id>.discordsays.com
  // through its proxy (the server redirects the Activity's start URL here, src/web/static.ts).
  //
  // Sign-in: the Embedded App SDK's authorize gives a code, which the server exchanges, checking
  // with Discord that the person is in this Activity instance and which server it is on (never the
  // SDK's guildId), and answers with an hour's screen token for that server's group. Names are as
  // on every screen: members who hide are "Nimetön", those who stay off screens aren't there. The token is asked for again before it ends.
  // It also lets its holder log drinks to their own account ("Lisää juoma", ActivityDrinks), and
  // invite others to it with Discord's own invite dialog ("Kutsu").
  import { DiscordSDK } from "@discord/embedded-app-sdk";
  import { onMount } from "svelte";
  import type { PresetItem, ScreenView } from "../../../../shared/api.ts";
  import ActivityDrinks from "#lib/ActivityDrinks.svelte";
  import { activitySession, screenWith, watchScreen, type WatchStatus } from "#lib/activity.ts";
  import { api, ApiError } from "#lib/api.ts";
  import Chart from "#lib/Chart.svelte";
  import { clock, decimal1, permille } from "#lib/format.ts";
  import { flip } from "svelte/animate";
  import { fade } from "svelte/transition";
  import CountTo from "#lib/CountTo.svelte";
  import SeriesKey, { slotsByName } from "#lib/SeriesKey.svelte";
  import Icon from "#lib/Icon.svelte";
  import { rankWatcher, REORDER_MS, reducedMotion } from "#lib/motion.ts";

  let view = $state<ScreenView | null>(null);
  let status = $state<"starting" | WatchStatus | "ended">("starting");
  let problem = $state<{ title: string; text: string } | null>(null);
  let innerWidth = $state(800);
  let innerHeight = $state(450);
  let token = $state("");
  let presets = $state<PresetItem[]>([]);
  let adding = $state(false);
  /** Opens Discord's dialog for inviting others to this Activity; set once signed in. */
  let invite = $state<(() => void) | null>(null);

  // Picture-in-picture and phones are small: the chart alone; the heading and the board when there's room.
  const small = $derived(innerWidth < 520 || innerHeight < 300);
  const showBoard = $derived(!small && innerWidth >= 900 && !!view && view.members.length > 1);
  // Not in picture-in-picture, where there is no room for the dialog either; phones have it.
  const canAdd = $derived(innerWidth >= 320 && innerHeight >= 300 && !!token);
  const boardRows = $derived(view?.members.filter((m) => m.permille > 0.005) ?? []);
  // Rows slide to a new rank and their numbers count to the new values, in step with the chart.
  const reorderMs = reducedMotion() ? 0 : REORDER_MS;
  // A row that moves up passes over the others, on the page's colour (none in a transparent embed).
  const watchRanks = rankWatcher();
  const risers = $derived(watchRanks(boardRows.map((m) => m.name)));
  // With rows on the board, the board is the legend: each row has the person's key, and the chart
  // drops its own legend to give the plot the room. Not if two people share a name: their keys
  // couldn't be told apart, so the chart keeps its legend.
  const slots = $derived(slotsByName(view?.chart.lines ?? []));
  const boardIsLegend = $derived(showBoard && boardRows.length > 0 && boardRows.every((m) => slots.has(m.name)));

  const PROBLEMS: Record<string, { title: string; text: string }> = {
    no_group: {
      title: "Palvelimella ei ole vielä ryhmää",
      text: "Ryhmä syntyy, kun joku sanoo palvelimella /moro. Sen jälkeen aktiviteetti näyttää liittyneiden promillet.",
    },
    not_in_activity: { title: "Et ole tässä aktiviteetissa", text: "Liity äänikanavan aktiviteettiin ja avaa se uudelleen." },
    too_many_screens: { title: "Liian monta katsojaa", text: "Ryhmän kuvaajaa katsoo jo niin moni, ettei uusia mahdu. Yritä myöhemmin uudelleen." },
    off: { title: "Aktiviteetti ei ole käytössä", text: "Tällä palvelimella ei ole Discord-bottia käytössä." },
    outside: { title: "Avaa Discordissa", text: "Tämä sivu toimii vain Discordin äänikanavan aktiviteettina." },
    denied: { title: "Kirjautuminen peruttiin", text: "Bläkkiskili tarvitsee Discord-tunnuksesi tunnisteen tarkistaakseen, että olet tässä aktiviteetissa. Avaa aktiviteetti uudelleen." },
    ended: { title: "Kuvaaja on päättynyt", text: "Aktiviteetti on päättynyt. Avaa se uudelleen." },
    network: { title: "Yhteys ei toimi", text: "Bläkkiskiliin ei saatu yhteyttä. Avaa aktiviteetti hetken päästä uudelleen." },
  };

  onMount(() => {
    let stopWatch: (() => void) | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let sdk: DiscordSDK;
    let clientId: string;

    /** A screen token from the server for this person in this instance (also the access token for the SDK). */
    async function signIn() {
      const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: "code", state: "", prompt: "none", scope: ["identify"] });
      return activitySession(code, sdk.instanceId);
    }

    function follow(next: string, expiresAt: number) {
      token = next;
      stopWatch?.();
      stopWatch = watchScreen(next, {
        update: (v) => (view = v),
        status: (s) => (status = s),
        end: () => {
          // Expired early or replaced: try once more for a new token; if that fails, it's over.
          void refresh(true);
        },
      });
      clearTimeout(refreshTimer);
      // Ten minutes before the token ends (it lasts an hour), checked again with Discord.
      refreshTimer = setTimeout(() => void refresh(false), Math.max(expiresAt - Date.now() - 10 * 60_000, 30_000));
    }

    let refreshing = false;
    async function refresh(afterEnd: boolean) {
      if (stopped || refreshing) return;
      refreshing = true;
      try {
        const next = await signIn();
        if (!stopped) follow(next.token, next.expiresAt);
      } catch (e) {
        if (afterEnd || (e instanceof ApiError && [403, 404].includes(e.status))) {
          stopWatch?.();
          token = "";
          adding = false;
          status = "ended";
          problem = (e instanceof ApiError && PROBLEMS[e.code]) || PROBLEMS.ended!;
        } else {
          // The old token still works for a while: try again in a minute.
          refreshTimer = setTimeout(() => void refresh(false), 60_000);
        }
      } finally {
        refreshing = false;
      }
    }

    (async () => {
      try {
        const config = await api.config();
        if (!config.discordActivity) return void (problem = PROBLEMS.off!);
        clientId = config.discordActivity;
        presets = config.presets;
      } catch {
        return void (problem = PROBLEMS.network!);
      }
      try {
        sdk = new DiscordSDK(clientId);
      } catch {
        // No frame_id and instance_id: not opened by Discord.
        return void (problem = PROBLEMS.outside!);
      }
      try {
        await sdk.ready();
        let session;
        try {
          session = await signIn();
        } catch (e) {
          if (e instanceof ApiError) throw e;
          return void (problem = PROBLEMS.denied!); // the authorize prompt was closed
        }
        await sdk.commands.authenticate({ access_token: session.accessToken });
        invite = () => void sdk.commands.openInviteDialog().catch(() => {});
        view = await screenWith(session.token);
        status = "live";
        if (!stopped) follow(session.token, session.expiresAt);
      } catch (e) {
        problem = (e instanceof ApiError && PROBLEMS[e.code]) || PROBLEMS.network!;
      }
    })();

    return () => {
      stopped = true;
      stopWatch?.();
      clearTimeout(refreshTimer);
    };
  });
</script>

<svelte:window bind:innerWidth bind:innerHeight />

<svelte:head>
  <title>{view?.title ?? "Bläkkiskili"} · Discord</title>
  <meta name="referrer" content="no-referrer" />
</svelte:head>

{#snippet addButton(extra: string)}
  <button type="button" class={["btn btn-primary", extra]} onclick={() => (adding = true)}><Icon name="plus" /> Lisää juoma</button>
{/snippet}

<main class={["flex h-screen min-h-0 flex-col overflow-hidden", small ? "gap-1 p-1.5" : "gap-3 p-[clamp(0.75rem,2vw,1.5rem)]"]}>
  {#if problem}
    <div class="m-auto max-w-[32rem] p-3 text-center">
      <h1 class="text-[1.3rem] tracking-normal">{problem.title}</h1>
      <p class="text-secondary">{problem.text}</p>
    </div>
  {:else if !view}
    <p class="m-auto text-secondary">{status === "reconnecting" ? "Yhteys katkesi, yritetään uudelleen…" : "Ladataan…"}</p>
  {:else}
    {#if !small}
      <header class="flex items-center justify-between gap-3">
        <div class="min-w-0">
          <h1 class="flex items-center gap-[0.4em] truncate text-[clamp(1.3rem,3.5vw,2.4rem)] tracking-normal">
            <img class="size-[0.9em] flex-none rounded-[0.1em]" src="/kili-256.jpg" alt="" width="40" height="40" />
            {view.title}
          </h1>
          <p class="m-0 text-secondary">
            Arvioidut promillet · {clock(view.now)}{status === "reconnecting" ? " · yhteys katkesi, yritetään uudelleen…" : ""}
          </p>
        </div>
        <div class="flex flex-none gap-2">
          {#if invite}<button type="button" class="btn" onclick={invite}><Icon name="users" /> Kutsu</button>{/if}
          {#if canAdd}{@render addButton("flex-none")}{/if}
        </div>
      </header>
    {/if}
    <div class={["grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-4", showBoard ? "grid-cols-[minmax(0,2fr)_minmax(14rem,1fr)]" : "grid-cols-[minmax(0,1fr)]"]}>
      <section class="min-h-0">
        {#if view.chart.lines.length}
          <Chart data={view.chart} big legend={!small && !boardIsLegend} fill animate />
        {:else}
          <p class="flex h-full items-center justify-center text-center text-secondary">Ei juomia viimeisen vuorokauden aikana.</p>
        {/if}
      </section>
      {#if showBoard}
        {#if boardRows.length}
          <ol class="grid max-h-full gap-1 self-start overflow-hidden" aria-label="Tilanne">
            {#each boardRows as m, i (m.name)}
              <li
                class="grid grid-cols-[2ch_1fr_auto] items-center gap-3 border-b border-line-soft py-1.5 text-[1.15rem] relative bg-surface-1 [:root[data-bg=transparent]_&]:bg-transparent"
                class:z-10={risers.has(m.name)}
                animate:flip={{ duration: reorderMs }}
                in:fade={{ duration: reorderMs }}
              >
                <span class="text-muted tabular-nums">{i + 1}</span>
                <!-- the key beside the name, and the portions under the value, leave the name room -->
                <span class="flex min-w-0 items-center gap-[0.4em]">{#if slots.has(m.name)}<SeriesKey slot={slots.get(m.name)!} />{/if}<span class="min-w-0 wrap-anywhere">{m.name}</span></span>
                <span class="grid justify-items-end leading-tight">
                  <span class="font-bold tabular-nums"><CountTo value={m.permille} format={permille} /><small class="ml-[0.1em] text-[0.6em] text-secondary">‰</small></span>
                  <span class="text-[0.65em] whitespace-nowrap text-secondary"><CountTo value={m.standardDrinks12h} format={decimal1} /> ann.</span>
                </span>
              </li>
            {/each}
          </ol>
        {:else}
          <p class="m-0 self-start text-secondary">Kenelläkään ei ole nyt promilleja.</p>
        {/if}
      {/if}
    </div>
    {#if small && canAdd}
      {@render addButton("w-full flex-none")}
    {/if}
    {#if !small}
      <footer class="text-xs text-secondary">
        Nimet ja promillet näkyvät kaikille tämän kanavan aktiviteetissa. Nimettömäksi pääsee komennolla <code>/nimeton</code>. Promillet ovat laskennallisia arvioita.
      </footer>
    {/if}
  {/if}
</main>

{#if adding && token}
  <ActivityDrinks {token} {presets} onclose={() => (adding = false)} />
{/if}

<script lang="ts">
  // The admin page's Palvelin tab: how the bots and the site have been doing in the last three days, in
  // periods of ten minutes (src/ops/loadhistory.ts). The limits are RUNBOOK §6's: change them together.
  import type { AdminLoadNow, AdminLoadSample, AdminLoadView, LoadCounted, LoadWork } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import LoadChart, { type LoadPoint } from "#lib/components/charts/LoadChart.svelte";
  import Loading from "#lib/components/ui/Loading.svelte";
  import Stat from "#lib/components/ui/Stat.svelte";
  import { clock, date } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import { usageBetween } from "#lib/loadnow.ts";

  /** Fetched again whenever `asked` changes (the page's Päivitä). */
  let { asked }: { asked: number } = $props();

  const LIVE_MS = 3000;
  const HOUR = 3600_000;
  const WINDOWS = [6, 24, 72] as const;
  const LIMITS = { loop: 100, loopMax: 1000, request: 200, board: 100, picture: 10_000, discord: 3000, botCpu: 70, cpu: 80, steal: 10, iowait: 10, disk: 85 };

  let view = $state.raw<AdminLoadView | null>(null);
  let error = $state("");
  let live = $state.raw<(AdminLoadNow & ReturnType<typeof usageBetween>) | null>(null);
  let following = $state<"on" | "lost" | "over">("on");
  let hours = $state<(typeof WINDOWS)[number]>(72);

  $effect(() => {
    void asked;
    api.adminLoad().then(
      (v) => ((view = v), (error = "")),
      (e) => (error = errorText(e)),
    );
  });

  // This moment's numbers, while the tab is in sight. They go on past the passkey's ten minutes, for
  // the twelve hours of the server's `adminWatching`; Päivitä, which asks for the passkey, starts them again.
  $effect(() => {
    void asked;
    const gone = new AbortController();
    let last: AdminLoadNow | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asking = false;
    const ask = async () => {
      clearTimeout(timer);
      if (asking || document.hidden) return;
      asking = true;
      let next = last ? LIVE_MS : 1000; // the processor's use takes two answers
      try {
        const now = await api.adminLoadNow(AbortSignal.any([gone.signal, AbortSignal.timeout(10_000)]));
        live = { ...now, ...usageBetween(last, now) };
        last = now;
        following = "on";
      } catch (e) {
        if (gone.signal.aborted) return;
        live = last = null;
        const over = e instanceof ApiError && [401, 403, 404].includes(e.status);
        following = over ? "over" : "lost";
        if (over) return;
        next = LIVE_MS;
      } finally {
        asking = false;
      }
      timer = setTimeout(ask, next);
    };
    const seen = () => {
      if (document.hidden) last = null; // an average over the time away wouldn't be this moment's
      else if (following !== "over") void ask();
    };
    following = "on";
    void ask();
    document.addEventListener("visibilitychange", seen);
    return () => {
      gone.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", seen);
    };
  });

  const t = $derived(T.admin.server);
  const n = $derived(new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 }));
  const from = $derived(view ? Math.max(view.now - hours * HOUR, Math.min(view.samples[0]?.at ?? view.now, view.now) - view.everyMs) : 0);
  const samples = $derived(view?.samples.filter((s) => s.at >= from) ?? []);
  const machine = $derived(view?.current.machine);
  /** Killed at this; a tenth below it is already close. */
  const memoryLimit = $derived(machine?.limitMb ?? undefined);

  type Of = (s: AdminLoadSample) => number | null;
  const p95 =
    (what: LoadWork): Of =>
    (s) =>
      s.workMs[what]?.p95 ?? null;
  const times =
    (what: LoadWork): Of =>
    (s) =>
      s.workMs[what]?.n ?? 0;
  const counted =
    (what: LoadCounted): Of =>
    (s) =>
      s.counts[what] ?? 0;
  const values = (of: Of) => samples.map(of).filter((v) => v !== null);
  const points = (of: Of): LoadPoint[] => samples.map((s) => ({ at: s.at, value: of(s) }));
  const highest = (of: Of) => Math.max(0, ...values(of));
  const total = (of: Of) => values(of).reduce((a, b) => a + b, 0);
  /** The middle one of the periods. */
  const usual = (of: Of): number | null => values(of).toSorted((a, b) => a - b)[Math.floor(values(of).length / 2)] ?? null;
  const show = (v: number | null) => (v === null ? "–" : n.format(v));
  /** "Over the limit in 3 periods", or nothing. */
  const over = (of: Of, limit: number) => {
    const count = values(of).filter((v) => v > limit).length;
    return count ? fill(t.over, { n: count }) : undefined;
  };

  const loop: Of = (s) => s.loopMs?.p99 ?? null;
  const memory: Of = (s) => s.machine.rssMb;
  const botCpu: Of = (s) => s.machine.botCpu;

  const restarts = $derived([...new Set([...samples, ...(view ? [view.current] : [])].map((s) => s.startedAt))].filter((at) => at > from));
  const since = (at: number) => {
    const ms = Math.max(0, (view?.now ?? at) - at);
    return ms < HOUR ? fill(t.minutes, { n: Math.round(ms / 60_000) }) : ms < 48 * HOUR ? fill(t.hours, { n: Math.round(ms / HOUR) }) : fill(t.days, { n: Math.floor(ms / 24 / HOUR) });
  };
  const snapshotEvery = $derived(view?.jobs.find((j) => j.name === "backup snapshot")?.everyMs);
  const snapshotLate = $derived(view?.snapshotAt && snapshotEvery && view.now - view.snapshotAt > 2 * snapshotEvery ? t.snapshot_late : undefined);

  interface Chart {
    label: string;
    of: Of;
    unit?: string;
    limit?: number;
  }
  const sections = $derived<{ title: string; text?: string; charts: Chart[] }[]>([
    {
      title: t.speed,
      text: t.speed_text,
      charts: [
        { label: t.loop, of: loop, unit: "ms", limit: LIMITS.loop },
        { label: t.loop_max, of: (s) => s.loopMs?.max ?? null, unit: "ms", limit: LIMITS.loopMax },
        { label: t.request, of: p95("request"), unit: "ms", limit: LIMITS.request },
        { label: t.page, of: p95("page"), unit: "ms" },
      ],
    },
    {
      title: t.machine,
      charts: [
        { label: t.memory, of: memory, unit: t.mb, limit: memoryLimit },
        { label: t.bot_cpu, of: botCpu, unit: "%", limit: LIMITS.botCpu },
        { label: t.cpu, of: (s) => s.machine.cpu, unit: "%", limit: LIMITS.cpu },
        { label: t.steal, of: (s) => s.machine.steal, unit: "%", limit: LIMITS.steal },
        { label: t.iowait, of: (s) => s.machine.iowait, unit: "%", limit: LIMITS.iowait },
        { label: t.wal, of: (s) => s.machine.walMb, unit: t.mb },
      ],
    },
    {
      title: t.site,
      charts: [
        { label: t.requests, of: (s) => s.requests },
        { label: t.streams, of: (s) => s.streams },
        { label: t.boards, of: times("board") },
        { label: t.board, of: p95("board"), unit: "ms", limit: LIMITS.board },
        { label: t.pictures, of: times("picture") },
        { label: t.picture, of: p95("picture"), unit: "ms", limit: LIMITS.picture },
      ],
    },
    {
      title: t.bots,
      text: t.bots_text,
      charts: [
        { label: t.telegram_n, of: times("telegram") },
        { label: t.telegram, of: p95("telegram"), unit: "ms" },
        { label: t.telegram_api, of: p95("telegramApi"), unit: "ms" },
        { label: t.telegram_failed, of: counted("telegramFailed") },
        { label: t.discord_n, of: times("discord") },
        { label: t.discord, of: p95("discord"), unit: "ms", limit: LIMITS.discord },
        { label: t.discord_work, of: p95("discordWork"), unit: "ms" },
      ],
    },
    {
      title: t.trouble,
      charts: [
        { label: t.errors, of: counted("errors") },
        { label: t.failed, of: (s) => s.failed },
        { label: t.refused, of: (s) => s.refused },
        { label: t.stalled, of: (s) => s.stalled },
      ],
    },
  ]);
  const cell = "border-t border-line-soft py-2 pr-3 text-right tabular-nums whitespace-nowrap";
  const head = "py-1 pr-3 text-right font-medium text-secondary";
</script>

{#if error}<p class="notice" role="alert">{error}</p>{/if}
{#if view && machine}
  <div class="flex flex-wrap items-baseline justify-between gap-x-4">
    <h2 class="m-0">{t.now}</h2>
    <p class="m-0 text-sm text-secondary">{fill(t[`live_${following}`], { n: LIVE_MS / 1000 })}</p>
  </div>
  <div class="grid grid-cols-2 gap-2.5 min-[48rem]:grid-cols-4">
    <Stat label={t.bot_cpu} value={show(live?.botUse ?? null)} unit="%" />
    <Stat label={t.cpu} value={show(live?.serverUse ?? null)} unit="%" />
    <Stat label={t.memory} value={show(live?.rssMb ?? null)} unit={t.mb} sub={fill(t.memory_limit, { limit: show(live?.limitMb ?? null) })} alert={live?.limitMb && live.rssMb > 0.9 * live.limitMb ? t.memory_full : undefined} />
    <Stat label={t.load} value={show(live?.load ?? null)} sub={t.load_sub} />
    <Stat label={t.streams_now} value={show(live?.streams ?? null)} sub={fill(t.most, { value: show(Math.max(live?.streams ?? 0, highest((s) => s.streams))) })} />
    <Stat label={t.disk} value={show(machine.diskUsed)} unit="%" sub={fill(t.disk_sub, { free: show(machine.diskFreeMb === null ? null : machine.diskFreeMb / 1024), db: show(machine.dbMb) })} alert={(machine.diskUsed ?? 0) > LIMITS.disk ? t.disk_full : undefined} />
    <Stat label={t.snapshot} value={view.snapshotAt ? since(view.snapshotAt) : "–"} sub={view.snapshotAt ? `${date(view.snapshotAt)} ${clock(view.snapshotAt)}` : t.snapshot_none} alert={snapshotLate} />
    <Stat label={t.uptime} value={since(view.current.startedAt)} sub={fill(t.restarts, { n: restarts.length })} alert={machine.oomKills ? fill(t.oom, { n: machine.oomKills }) : undefined} />
  </div>

  <h2 class="mt-2 mb-0">{t.lately}</h2>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <p class="m-0 text-sm text-secondary">{t.text}</p>
    <div class="flex gap-1" role="group" aria-label={t.window}>
      {#each WINDOWS as w (w)}
        <button class={["btn btn-sm", hours === w ? "btn-primary" : "btn-ghost"]} aria-pressed={hours === w} onclick={() => (hours = w)}>{w < 72 ? fill(t.hours, { n: w }) : fill(t.days, { n: w / 24 })}</button>
      {/each}
    </div>
  </div>

  <div class="grid grid-cols-2 gap-2.5 min-[48rem]:grid-cols-3">
    <Stat label={t.loop} value={show(usual(loop))} unit="ms" sub={fill(t.worst, { value: `${show(highest(loop))} ms` })} alert={over(loop, LIMITS.loop)} />
    <Stat label={t.request} value={show(usual(p95("request")))} unit="ms" sub={fill(t.worst, { value: `${show(highest(p95("request")))} ms` })} alert={over(p95("request"), LIMITS.request)} />
    <Stat label={t.memory} value={show(usual(memory))} unit={t.mb} sub={fill(t.worst, { value: `${show(highest(memory))} ${t.mb}` })} alert={memoryLimit ? over(memory, 0.9 * memoryLimit) : undefined} />
    <Stat label={t.bot_cpu} value={show(usual(botCpu))} unit="%" sub={fill(t.worst, { value: `${show(highest(botCpu))} %` })} alert={over(botCpu, LIMITS.botCpu)} />
    <Stat
      label={t.requests_all}
      value={show(total((s) => s.requests))}
      sub={fill(t.requests_sub, { refused: show(total((s) => s.refused)) })}
      alert={total((s) => s.failed) ? fill(t.failed_n, { n: total((s) => s.failed) }) : undefined}
    />
    <Stat label={t.errors_all} value={show(total(counted("errors")))} sub={t.errors_sub} />
  </div>

  {#if samples.length === 0}
    <p class="notice m-0">{t.first}</p>
  {:else}
    {#each sections as section (section.title)}
      <section class="card">
        <h2>{section.title}</h2>
        {#if section.text}<p class="mt-0 text-sm text-secondary">{section.text}</p>{/if}
        <div class="grid gap-5 md:grid-cols-2">
          {#each section.charts as c (c.label)}
            <LoadChart label={c.label} points={points(c.of)} {from} to={view.now} everyMs={view.everyMs} unit={c.unit} limit={c.limit} {restarts} />
          {/each}
        </div>
      </section>
    {/each}
    <p class="m-0 text-xs text-muted">{t.legend}</p>
  {/if}

  <section class="card">
    <h2>{t.routes}</h2>
    {#if view.routes.length === 0}
      <p class="m-0 text-secondary">{t.routes_none}</p>
    {:else}
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-sm">
          <thead>
            <tr><th class="py-1 pr-3 text-left font-medium text-secondary">{t.route}</th><th class={head}>{t.route_failed}</th><th class={head}>{t.route_refused}</th><th class={head}>{t.route_slow}</th><th class={head}>{t.route_max}</th></tr>
          </thead>
          <tbody>
            {#each view.routes as r (r.route)}
              <!-- On a phone the address has a row of its own: beside four numbers it would break mid-word. -->
              <tr class="sm:hidden"><td colspan="5" class="border-t border-line-soft pt-2 wrap-anywhere"><code>{r.route}</code></td></tr>
              <tr class="max-sm:[&>td]:border-t-0">
                <td class="border-t border-line-soft py-2 pr-3 wrap-anywhere"><code class="max-sm:hidden">{r.route}</code></td>
                <td class={[cell, r.failed && "font-medium text-danger"]}>{n.format(r.failed)}</td>
                <td class={cell}>{n.format(r.refused)}</td>
                <td class={cell}>{n.format(r.slow)}</td>
                <td class={cell}>{r.slow ? `${n.format(r.maxMs)} ms` : "–"}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  <section class="card">
    <h2>{t.jobs}</h2>
    <p class="mt-0 text-sm text-secondary">{t.jobs_text}</p>
    <div class="overflow-x-auto">
      <table class="w-full border-collapse text-sm">
        <thead>
          <tr><th class="py-1 pr-3 text-left font-medium text-secondary">{t.job}</th><th class={head}>{t.job_last}</th><th class={head}>{t.job_ms}</th><th class={head}>{t.job_runs}</th><th class={head}>{t.job_failures}</th></tr>
        </thead>
        <tbody>
          {#each view.jobs as j (j.name)}
            <tr>
              <td class="border-t border-line-soft py-2 pr-3">{j.name}</td>
              <td class={[cell, "max-sm:whitespace-normal", j.lastFailed && "font-medium text-danger"]}>{j.lastAt === null ? t.job_never : clock(j.lastAt)}{j.running ? ` · ${t.job_running}` : j.lastFailed ? ` · ${t.job_failed}` : ""}</td>
              <td class={cell}>{j.lastMs === null ? "–" : `${n.format(j.lastMs)} ms`}</td>
              <td class={cell}>{n.format(j.runs)}</td>
              <td class={[cell, j.failures && "font-medium text-danger"]}>{n.format(j.failures)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>
{:else if !error}
  <Loading text={T.loading.admin} />
{/if}

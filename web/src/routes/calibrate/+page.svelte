<script lang="ts">
  import { refreshEstimate } from "#lib/ui/headerestimate.svelte.ts";
  import Loading from "#lib/components/ui/Loading.svelte";
  import { largeTitle } from "#lib/ui/pagetitle.svelte.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { onMount } from "svelte";
  import type { BacModelChoice, BacUnit, CalibrationComparison, CalibrationView, ErrorStats, ObservationItem, ObservationRequest } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import CalibrationPlot, { type PlotPoint } from "#lib/components/charts/CalibrationPlot.svelte";
  import { clock, permille } from "#lib/format.ts";
  import { dayAndTime } from "#lib/ui/fidate.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Stat from "#lib/components/ui/Stat.svelte";
  import TextField from "#lib/components/ui/TextField.svelte";
  import { around, fill, intlLocale, T } from "#lib/i18n.svelte.ts";

  // Calibrate: breathalyzer readings next to the estimate at the same moment. The server checks
  // and computes everything (src/lib/calibration.ts); this page only shows it.

  const UNITS: { id: BacUnit; short: string; step: string; max: number }[] = [
    { id: "permille", short: "‰", step: "0.01", max: 5 },
    { id: "percent", short: "%", step: "0.001", max: 0.5 },
    { id: "mg_l", short: "mg/l", step: "0.01", max: 2.5 },
  ];
  const unitOf = (u: BacUnit) => UNITS.find((x) => x.id === u)!;

  let view = $state<CalibrationView | null>(null);
  let error = $state("");
  let message = $state("");
  let busy = $state(false);

  // The form: adding a new reading, or editing `editing`.
  let editing = $state<ObservationItem | null>(null);
  let day = $state("");
  let time = $state("");
  let value = $state("");
  let unit = $state<BacUnit>("permille");
  let deviceMaker = $state("");
  let deviceModel = $state("");
  let notes = $state("");
  let formError = $state("");
  let form: HTMLElement | undefined = $state();

  const today = $derived(dayAndTime(Date.now()).day);

  function resetForm() {
    editing = null;
    ({ day, time } = dayAndTime(Date.now()));
    value = "";
    formError = "";
    notes = "";
    // The device stays: the same breathalyzer is usually used again.
  }

  function edit(o: ObservationItem) {
    editing = o;
    ({ day, time } = dayAndTime(o.measuredAt));
    value = String(o.value);
    unit = o.unit;
    deviceMaker = o.deviceMaker ?? "";
    deviceModel = o.deviceModel ?? "";
    notes = o.notes ?? "";
    formError = "";
    message = "";
    form?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // The model chosen here, or refitted from the readings, changes the header's estimate.
  $effect(() => {
    if (view?.model) void refreshEstimate();
  });

  async function load() {
    try {
      view = await api.calibration();
      error = "";
    } catch (e) {
      error = errorText(e);
    }
  }

  onMount(() => {
    resetForm();
    void load();
  });

  /** What to send; a message when the form isn't right. */
  function request(): ObservationRequest | string {
    const at = day && time ? new Date(`${day}T${time}`).getTime() : NaN;
    if (Number.isNaN(at)) return T.calibrate.pick_time;
    if (at > Date.now() + 60_000) return T.calibrate.future;
    const v = Number(value.replace(",", "."));
    const u = unitOf(unit);
    if (value.trim() === "" || !Number.isFinite(v) || v < 0 || v > u.max) return fill(T.calibrate.range, { max: n3.format(u.max), unit: u.short });
    return { measuredAt: at, value: v, unit, deviceMaker: deviceMaker.trim() || null, deviceModel: deviceModel.trim() || null, notes: notes.trim() || null };
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const req = request();
    if (typeof req === "string") {
      formError = req;
      return;
    }
    busy = true;
    formError = "";
    try {
      if (editing) await api.updateObservation(editing.id, req);
      else await api.addObservation(req);
      message = editing ? T.calibrate.updated : T.calibrate.saved;
      resetForm();
      await load();
    } catch (err) {
      formError = err instanceof ApiError && err.code === "invalid_time" ? T.calibrate.invalid_time : errorText(err);
    } finally {
      busy = false;
    }
  }

  async function remove(o: ObservationItem) {
    if (!(await ask({ text: fill(T.calibrate.delete_ask, { when: when(o.measuredAt) }), ok: T.calibrate.delete, danger: true }))) return;
    busy = true;
    try {
      await api.deleteObservation(o.id);
      if (editing?.id === o.id) resetForm();
      message = T.calibrate.deleted;
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  let deleteText = $state("");
  async function removeAll() {
    busy = true;
    try {
      const r = await api.deleteAllObservations();
      message = T.calibrate.deleted_n(r.deleted);
      deleteText = "";
      resetForm();
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  // The list of readings: one row each, opened for the rest, and only the latest until the button
  // brings more, so the page stays short as readings add up.
  const MORE = 30;
  let listed = $state(10);
  let open = $state<number[]>([]);
  const toggle = (id: number) => (open = open.includes(id) ? open.filter((x) => x !== id) : [...open, id]);

  // Which model the estimates use.
  let modelBusy = $state(false);
  let modelError = $state("");
  async function chooseModel(choice: BacModelChoice) {
    if (!view || view.model.choice === choice) return;
    const anyway = choice === "calibrated" && view.model.status !== "ready";
    modelBusy = true;
    modelError = "";
    try {
      view.model = await api.chooseModel(choice, anyway);
      message =
        choice === "default"
          ? T.calibrate.model_default
          : anyway
            ? T.calibrate.model_trial
            : T.calibrate.model_on;
    } catch (err) {
      modelError = errorText(err);
      await load(); // the radio buttons back to what is in use
    } finally {
      modelBusy = false;
    }
  }
  const factorText = (f: number) => f.toLocaleString(intlLocale(), { maximumFractionDigits: 3 });
  const percentText = (f: number) => pct.format(Math.round((f - 1) * 100));
  const rateText = (r: number) => r.toLocaleString(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 3 });

  let researchBusy = $state(false);
  let researchError = $state("");
  async function setConsent(consent: boolean) {
    if (!view) return;
    researchBusy = true;
    researchError = "";
    try {
      view.research = await api.researchConsent(consent, consent ? view.research.version : undefined);
    } catch (err) {
      researchError = errorText(err);
    } finally {
      researchBusy = false;
    }
  }

  // ---------- text ----------

  const n3 = $derived(new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 3 }));
  const pct = $derived(new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0, signDisplay: "exceptZero" }));
  const signed = (v: number) => (v > 0.0005 ? "+" : v < -0.0005 ? "−" : "±") + permille(Math.abs(v));
  const when = (ms: number) =>
    fill(T.calibrate.at, { date: new Date(ms).toLocaleDateString(intlLocale(), { weekday: "short", day: "numeric", month: "numeric", year: "numeric" }), time: clock(ms) });
  const reading = (o: ObservationItem) => `${n3.format(o.value)} ${unitOf(o.unit).short}`;
  const isoDay = (ms: number) => dayAndTime(ms).day;
  const sessionLink = (o: ObservationItem) =>
    o.session ? `/logbook?range=custom&from=${isoDay(o.session.start)}&to=${isoDay(o.measuredAt)}` : "/logbook";
  const main = (o: ObservationItem): CalibrationComparison | undefined => o.comparisons[0];

  const stat = (s: ErrorStats, pick: keyof Omit<ErrorStats, "n">) => {
    const v = s[pick];
    return v === null ? "–" : pick === "meanError" ? signed(v) : permille(v);
  };
  const statSub = (s: ErrorStats, min: number) =>
    s.meanAbsoluteError === null ? fill(T.calibrate.need_min, { readings: T.calibrate.readings(s.n), min }) : T.calibrate.from_n(s.n);

  const comparable = $derived(view ? view.observations.filter((o) => main(o)?.status === "ok") : []);
  const tip = (o: ObservationItem) => {
    const c = main(o)!;
    return [
      when(o.measuredAt),
      fill(T.calibrate.tip_reading, { v: permille(o.permille) }),
      fill(T.calibrate.tip_estimate, { v: permille(c.estimate!) }),
      fill(T.calibrate.tip_difference, { v: signed(c.difference!) }),
    ];
  };
  const overTime = $derived<PlotPoint[]>(
    [...comparable].reverse().map((o) => ({ key: o.id, x: o.measuredAt, y: main(o)!.difference!, phase: main(o)!.phase, lines: tip(o) })),
  );
  const versus = $derived<PlotPoint[]>(
    comparable.map((o) => ({ key: o.id, x: o.permille, y: main(o)!.estimate!, phase: main(o)!.phase, lines: tip(o) })),
  );
</script>

<svelte:head><title>{T.layout.nav.calibrate} · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[46rem]">
    <div class="page-top"><span class="page-red" aria-hidden="true"></span>
      <h1 use:largeTitle={T.layout.nav.calibrate}>{T.layout.nav.calibrate}</h1>
      <p class="mt-1.5 mb-0 text-lg text-on-header/80">
        {T.calibrate.intro}
      </p>
    </div>

    <section class="card card-panel mb-4" aria-labelledby="limits">
      <h2 id="limits" class="mb-1.5 text-lg">{T.calibrate.read_first}</h2>
      <p class="my-1.5">
        {T.calibrate.limits}
      </p>
      <p class="my-1.5">
        <strong>{T.calibrate.not_driving}</strong> {T.calibrate.not_driving_rest}
      </p>
      <details class="mt-2">
        <summary class="cursor-pointer font-semibold">{T.calibrate.how_compared}</summary>
        <ul class="mt-1.5 list-disc space-y-1 pl-5 text-secondary">
          {#each T.calibrate.compared as item, i (i)}<li>{item}</li>{/each}
          <li>{fill(T.calibrate.conversion, { ratio: view?.breathRatio ?? 2100 })}</li>
          <li>
            {T.calibrate.method_shown}
            {#each view?.algorithms ?? [] as a (a.id + a.version)}<strong>{fill(T.calibrate.algorithm, { name: a.name, version: a.version })}</strong> {a.description}{/each}
            {T.calibrate.against_default}
          </li>
        </ul>
      </details>
    </section>

    {#if error}<ErrorToast message={error} />{/if}
    {#if message}<p class="notice mb-4" role="status"><Icon name="check" /> <span>{message}</span></p>{/if}

    <form class="card card-panel mb-4 scroll-mt-4" bind:this={form} onsubmit={save} aria-labelledby="form-title">
      <h2 id="form-title" class="mb-1">{editing ? T.calibrate.edit_title : T.calibrate.add_title}</h2>
      {#if !editing}<p class="mt-0 mb-2.5 text-[0.9rem] text-secondary">{@html T.calibrate.telegram_html}</p>{/if}
      <div class="mb-3 grid grid-cols-2 gap-3">
        <label class="grid gap-1.25">{T.calibrate.day}
          <TextField kind="date" bind:value={day} max={today} label={T.calibrate.day_label} />
        </label>
        <label class="grid gap-1.25">{T.calibrate.time}
          <TextField kind="time" bind:value={time} label={T.calibrate.time_label} />
        </label>
      </div>
      <div class="mb-3 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
        <label class="grid gap-1.25">{T.calibrate.value}
          <input type="text" inputmode="decimal" bind:value placeholder={T.calibrate.examples[unit]} required autocomplete="off" />
        </label>
        <label class="grid gap-1.25">{T.calibrate.unit}
          <select bind:value={unit}>
            {#each UNITS as u (u.id)}<option value={u.id}>{T.calibrate.units[u.id]}</option>{/each}
          </select>
        </label>
      </div>
      <div class="mb-3 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
        <label class="grid gap-1.25">{T.calibrate.maker} <span class="text-sm text-secondary">{T.calibrate.optional}</span>
          <input type="text" bind:value={deviceMaker} maxlength="60" autocomplete="off" />
        </label>
        <label class="grid gap-1.25">{T.calibrate.model_field} <span class="text-sm text-secondary">{T.calibrate.optional}</span>
          <input type="text" bind:value={deviceModel} maxlength="60" autocomplete="off" />
        </label>
      </div>
      <label class="mb-3 grid gap-1.25">{T.calibrate.notes} <span class="text-sm text-secondary">{T.calibrate.notes_hint}</span>
        <textarea rows="2" bind:value={notes} maxlength="500"></textarea>
      </label>
      <div class="flex flex-wrap items-center gap-3">
        <button class="btn btn-primary" type="submit" disabled={busy}><Icon name="check" /> {editing ? T.calibrate.save_changes : T.calibrate.save}</button>
        {#if editing}<button class="btn" type="button" onclick={resetForm} disabled={busy}>{T.calibrate.cancel_edit}</button>{/if}
        {#if formError}<ErrorToast message={formError} />{/if}
      </div>
    </form>

    {#if view}
      {@const s = view.summary}
      <section class="mb-4" aria-labelledby="summary">
        <h2 id="summary" class="mb-1">{T.calibrate.summary}</h2>
        <p class="mt-0 mb-2.5 text-secondary">
          {fill(T.calibrate.summary_text, { name: s.algorithm.name, version: s.algorithm.version, min: s.minSample })}{#if s.comparable > 0 && s.comparable < 10}{T.calibrate.summary_few}{/if}.
        </p>
        <div class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2.5" aria-live="polite">
          <Stat label={T.calibrate.stat_readings} value={s.observations} sub={s.comparable < s.observations ? T.calibrate.comparable_n(s.comparable) : undefined} />
          <Stat label={T.calibrate.stat_sessions} value={s.sessions} sub={T.calibrate.stat_sessions_sub} />
          <Stat label={T.calibrate.mean_error} value={stat(s.all, "meanError")} unit={s.all.meanError === null ? undefined : "‰"} sub={statSub(s.all, s.minSample)} />
          <Stat label={T.calibrate.mean_abs} value={stat(s.all, "meanAbsoluteError")} unit={s.all.meanAbsoluteError === null ? undefined : "‰"} sub={statSub(s.all, s.minSample)} />
          <Stat label={T.calibrate.median_abs} value={stat(s.all, "medianAbsoluteError")} unit={s.all.medianAbsoluteError === null ? undefined : "‰"} sub={statSub(s.all, s.minSample)} />
        </div>
        {#if s.comparable > 0}
          <table class="mt-3 w-full border-collapse text-[0.95rem] [&_:is(th,td)]:border-b [&_:is(th,td)]:border-line [&_:is(th,td)]:py-1.25 [&_:is(th,td)]:pr-2 [&_:is(th,td)]:text-left [&_td]:tabular-nums">
            <caption class="mb-1 text-left text-secondary">{T.calibrate.by_phase}</caption>
            <thead><tr><th>{T.calibrate.phase_col}</th><th>{T.calibrate.stat_readings}</th><th>{T.calibrate.mean_error}</th><th>{T.calibrate.mean_abs}</th></tr></thead>
            <tbody>
              {#each [{ name: T.calibrate.absorbing, st: s.absorption }, { name: T.calibrate.burning, st: s.elimination }] as { name, st } (name)}
                <tr><td>{name}</td><td>{st.n}</td><td>{stat(st, "meanError")}{st.meanError === null ? "" : " ‰"}</td><td>{stat(st, "meanAbsoluteError")}{st.meanAbsoluteError === null ? "" : " ‰"}</td></tr>
              {/each}
            </tbody>
          </table>
        {/if}
      </section>

      {#if comparable.length >= 2}
        <section class="card card-panel mb-4 grid gap-5" aria-label={T.calibrate.charts}>
          <div>
            <h2 class="mb-1 text-lg">{T.calibrate.over_time}</h2>
            <p class="mt-0 mb-2 text-[0.9rem] text-secondary">{T.calibrate.over_time_text}</p>
            <CalibrationPlot kind="time" points={overTime} label={T.calibrate.over_time_label} />
          </div>
          <div>
            <h2 class="mb-1 text-lg">{T.calibrate.versus}</h2>
            <p class="mt-0 mb-2 text-[0.9rem] text-secondary">{T.calibrate.versus_text}</p>
            <CalibrationPlot kind="scatter" points={versus} label={T.calibrate.versus_label} />
          </div>
        </section>
      {/if}

      {@const m = view.model}
      {@const shown = m.inUse ?? m.fitted}
      {@const selectable = m.status === "ready" || m.canTry || m.choice === "calibrated"}
      <section class="card card-panel mb-4" aria-labelledby="model">
        <h2 id="model" class="mb-1.5">{T.calibrate.model_title}</h2>
        <p class="my-1.5 text-secondary">{T.calibrate.model_intro}</p>

        {#if shown}
          <div class="my-3 grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2.5">
            <Stat label={T.calibrate.dose} value={factorText(shown.doseFactor)} sub={fill(T.calibrate.dose_sub, { p: percentText(shown.doseFactor) })} />
            <Stat label={T.calibrate.burn} value={rateText(shown.eliminationRate)} unit="‰/h" sub={fill(T.calibrate.burn_sub, { v: rateText(m.defaults.eliminationRate) })} />
            {#if m.cv}
              <Stat label={T.calibrate.error_default} value={permille(m.cv.default)} unit="‰" sub={T.calibrate.on_average} />
              <Stat label={T.calibrate.error_own} value={permille(m.cv.calibrated)} unit="‰" sub={T.calibrate.on_average} />
            {/if}
          </div>
        {/if}

        {#if m.status === "need_more"}
          <p class="my-3">
            {fill(T.calibrate.need_more, { samples: m.minSamples, sessions: m.minSessions })} <strong>{m.samples}</strong>
            {T.calibrate.samples_word(m.samples)}, <strong>{m.sessions}</strong> {T.calibrate.sessions_word(m.sessions)}.{#if m.canTry}
              {T.calibrate.can_try}{/if}
          </p>
        {:else if m.status === "no_better"}
          <p class="my-3">{T.calibrate.no_better}</p>
        {/if}
        {#if m.bound === "low_dose"}
          <div class="my-3">
            <p class="m-0">
              <strong>{T.calibrate.differ}</strong> {T.calibrate.low_text}
            </p>
            <p class="mt-2 mb-0">{T.calibrate.check_first}</p>
            <ul class="mt-1.5 list-disc space-y-1 pl-5">
              {#each T.calibrate.checks as item, i (i)}<li>{item}</li>{/each}
            </ul>
            <p class="mt-2 mb-0">{T.calibrate.unsure}</p>
          </div>
        {:else if m.bound === "high_dose"}
          <p class="my-3">
            <strong>{T.calibrate.differ}</strong> {T.calibrate.high_text}
          </p>
        {:else if m.bound === "burn"}
          <p class="my-3">
            <strong>{T.calibrate.burn_differs}</strong> {T.calibrate.burn_text}
          </p>
        {/if}

        <fieldset class="mt-3" disabled={modelBusy}>
          <legend class="mb-1.5 font-semibold">{T.calibrate.choose_legend}</legend>
          <label class="flex items-center gap-2.5 py-1.25">
            <input type="radio" name="model" checked={m.choice === "default"} onchange={() => chooseModel("default")} />
            {fill(T.calibrate.with_default, { name: m.base.name, version: m.base.version })}
          </label>
          <label class={["flex items-center gap-2.5 py-1.25", !selectable && "text-muted"]}>
            <input type="radio" name="model" checked={m.choice === "calibrated"} disabled={!selectable} onchange={() => chooseModel("calibrated")} />
            {T.calibrate.with_own}{#if m.status !== "ready"}{" "}<span class="text-secondary">{T.calibrate.trial_note}</span>{/if}
          </label>
        </fieldset>
        <p class="mt-1.5 mb-0 text-[0.9rem] text-secondary">
          {#if m.inUse}{fill(m.status === "ready" ? T.calibrate.in_use_since : T.calibrate.trial_since, { when: when(m.inUse.since) })}
          {:else if m.choice === "calibrated"}{T.calibrate.when_ready}
          {/if}{T.calibrate.applies}
        </p>
        {#if modelError}<ErrorToast message={modelError} />{/if}

        <details class="mt-2">
          <summary class="cursor-pointer font-semibold">{T.calibrate.how_model}</summary>
          <ul class="mt-1.5 list-disc space-y-1 pl-5 text-secondary">
            <li>{fill(T.calibrate.model_base, { name: m.base.name, version: m.base.version, rate: rateText(m.defaults.eliminationRate) })}</li>
            <li>{fill(T.calibrate.model_used, { min: permille(m.minEstimate), minutes: m.minMinutesAfterDrink })}</li>
            <li>
              {fill(T.calibrate.model_shrink, {
                doseMin: factorText(m.ranges.doseFactor[0]),
                doseMax: factorText(m.ranges.doseFactor[1]),
                rateMin: rateText(m.ranges.eliminationRate[0]),
                rateMax: rateText(m.ranges.eliminationRate[1]),
              })}
            </li>
            <li>
              {fill(T.calibrate.model_cv, { pct: Math.round(m.minImprovement * 100), abs: permille(m.minImprovementAbs), trial: m.minTrialSamples })}
            </li>
            <li>{T.calibrate.model_refit}</li>
            <li>{T.calibrate.model_device}</li>
          </ul>
        </details>
      </section>

      <section class="card card-panel mb-4" aria-labelledby="history">
        <h2 id="history" class="mb-1">{T.calibrate.history}</h2>
        {#if view.observations.length}
          <ul>
            {#each view.observations.slice(0, listed) as o (o.id)}
              {@const c = main(o)}
              {@const isOpen = open.includes(o.id)}
              <li class="border-t border-line-soft first:border-t-0">
                <h3 class="m-0 text-base font-medium">
                  <button class="press flex w-full items-center gap-3 rounded-sm py-2.5 text-left" aria-expanded={isOpen} aria-controls={isOpen ? `o${o.id}` : undefined} onclick={() => toggle(o.id)}>
                    <span class="grid min-w-0 flex-1 gap-0.5">
                      <span class="first-letter:uppercase">{when(o.measuredAt)}</span>
                      <span class="text-sm font-normal text-secondary tabular-nums">{c?.status === "ok" ? fill(T.calibrate.row_compared, { estimate: permille(c.estimate!), difference: signed(c.difference!) }) : T.calibrate.row_none}</span>
                    </span>
                    <span class="shrink-0 tabular-nums">{reading(o)}</span>
                    <span class={["flex text-secondary transition-transform", isOpen ? "rotate-90" : "rotate-0"]}><Icon name="chevron-right" /></span>
                  </button>
                </h3>
                {#if isOpen}
                  <div id="o{o.id}" class="animate-fade-in pb-3">
                    <dl class="my-1.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 tabular-nums">
                      <dt class="text-secondary">{T.calibrate.dt_reading}</dt>
                      <dd class="m-0 font-semibold">{reading(o)}{#if o.unit !== "permille"}{" "}<span class="font-normal text-secondary">≈ {permille(o.permille)} ‰</span>{/if}</dd>
                      {#if c?.status === "ok"}
                        <dt class="text-secondary">{T.calibrate.dt_estimate}</dt>
                        <dd class="m-0">{permille(c.estimate!)} ‰ <span class="text-secondary">· {c.algorithm.name} v{c.algorithm.version}</span></dd>
                        <dt class="text-secondary">{T.calibrate.dt_difference}</dt>
                        <dd class="m-0">{signed(c.difference!)} ‰{#if c.relative !== null} <span class="text-secondary">({pct.format(c.relative * 100)} %)</span>{/if}</dd>
                        {#if c.phase}
                          <dt class="text-secondary">{T.calibrate.dt_phase}</dt>
                          <dd class="m-0">{T.calibrate.phase[c.phase]}</dd>
                        {/if}
                      {:else}
                        <dt class="text-secondary">{T.calibrate.dt_estimate}</dt>
                        <dd class="m-0 text-secondary">{T.calibrate.no_comparison}</dd>
                      {/if}
                      <dt class="text-secondary">{T.calibrate.dt_session}</dt>
                      <dd class="m-0">
                        {#if o.session}
                          <a href={sessionLink(o)}>{fill(T.calibrate.session, { start: clock(o.session.start), end: clock(o.session.end), drinks: T.calibrate.drinks_n(o.session.drinks) })}</a>
                        {:else}
                          <span class="text-secondary">{T.calibrate.no_session}</span>
                        {/if}
                      </dd>
                      {#if o.deviceMaker || o.deviceModel}
                        <dt class="text-secondary">{T.calibrate.device}</dt>
                        <dd class="m-0">{[o.deviceMaker, o.deviceModel].filter(Boolean).join(" ")}</dd>
                      {/if}
                    </dl>
                    {#if o.notes}<p class="my-1.5 whitespace-pre-line text-secondary">{o.notes}</p>{/if}
                    <div class="mt-2 flex flex-wrap gap-2">
                      <button class="btn btn-sm" disabled={busy} onclick={() => edit(o)} aria-label={fill(T.calibrate.edit_label, { when: when(o.measuredAt) })}><Icon name="edit" /> {T.calibrate.edit}</button>
                      <button class="btn btn-sm" disabled={busy} onclick={() => remove(o)} aria-label={fill(T.calibrate.delete_label, { when: when(o.measuredAt) })}><Icon name="trash" /> {T.calibrate.delete}</button>
                    </div>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
          {#if view.observations.length > listed}
            <div class="mt-3 flex justify-center"><button class="btn" onclick={() => (listed += MORE)}>{T.logbook.older}</button></div>
          {/if}
        {:else}
          <p class="mb-0 text-secondary">{T.calibrate.empty}</p>
        {/if}
      </section>

      <section class="card card-panel mb-4" aria-labelledby="research">
        <h2 id="research">{T.calibrate.research}</h2>
        <p class="text-secondary">
          {T.calibrate.research_text}
          {#if !view.research.collecting}<strong class="text-fg">{T.calibrate.not_collecting}</strong>{/if}
        </p>
        <details>
          <summary class="cursor-pointer font-semibold">{fill(T.calibrate.read_what, { version: view.research.version })}</summary>
          {#each view.research.text as paragraph, i (i)}<p class="my-2">{paragraph}</p>{/each}
        </details>
        {#if view.research.consentedVersion && !view.research.consented}
          <p class="text-secondary">{T.calibrate.older_version}</p>
        {/if}
        <div class="mt-3 flex flex-wrap items-center gap-3" aria-live="polite">
          {#if view.research.consented}
            <span><Icon name="check" /> {fill(T.calibrate.signed_up, { date: new Date(view.research.consentedAt!).toLocaleDateString(intlLocale()) })}</span>
            <button class="btn" disabled={researchBusy} onclick={() => setConsent(false)}>{T.calibrate.withdraw}</button>
          {:else}
            <button class="btn" disabled={researchBusy} onclick={() => setConsent(true)}>{T.calibrate.sign_up}</button>
          {/if}
          {#if researchError}<ErrorToast message={researchError} />{/if}
        </div>
      </section>

      {#if view.observations.length > 0}
        <section class="card card-panel mb-4" aria-labelledby="delete-all">
          <h2 id="delete-all">{T.calibrate.delete_all}</h2>
          <p class="text-secondary">{T.calibrate.delete_all_text(view.observations.length)}</p>
          <details>
            <summary class="cursor-pointer font-semibold">{T.calibrate.delete_all_open}</summary>
            <form
              class="mt-3 grid max-w-[22rem] gap-3"
              onsubmit={(e) => {
                e.preventDefault();
                void removeAll();
              }}
            >
              <label class="grid gap-1.25"><span>{T.parts.delete_account.type_before} <strong>{T.parts.delete_account.word}</strong> {T.parts.delete_account.type_after}</span>
                <input type="text" bind:value={deleteText} autocomplete="off" />
              </label>
              <button class="btn btn-danger" type="submit" disabled={busy || deleteText.trim().toLowerCase() !== T.parts.delete_account.word}>
                <Icon name="trash" /> {T.calibrate.delete_all}
              </button>
            </form>
          </details>
        </section>
      {/if}
    {:else if !error}
      <Loading text={T.loading.readings} />
    {/if}
  </div>
</main>

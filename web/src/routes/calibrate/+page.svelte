<script lang="ts">
  import { largeTitle } from "#lib/pagetitle.svelte.ts";
  import { ask } from "#lib/confirm.svelte.ts";
  import ErrorToast from "#lib/ErrorToast.svelte";
  import { onMount } from "svelte";
  import type { BacModelChoice, BacUnit, CalibrationComparison, CalibrationView, ErrorStats, ObservationItem, ObservationRequest } from "../../../../shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import CalibrationPlot, { type PlotPoint } from "#lib/CalibrationPlot.svelte";
  import { clock, permille } from "#lib/format.ts";
  import { dayAndTime } from "#lib/fidate.ts";
  import Icon from "#lib/Icon.svelte";
  import Stat from "#lib/Stat.svelte";
  import TextField from "#lib/TextField.svelte";

  // Calibrate: breathalyzer readings next to the estimate at the same moment. The server checks
  // and computes everything (src/lib/calibration.ts); this page only shows it.

  const UNITS: { id: BacUnit; label: string; short: string; step: string; max: number }[] = [
    { id: "permille", label: "Promillea (‰)", short: "‰", step: "0.01", max: 5 },
    { id: "percent", label: "Prosenttia (%, g/100 ml)", short: "%", step: "0.001", max: 0.5 },
    { id: "mg_l", label: "mg/l uloshengitysilmaa", short: "mg/l", step: "0.01", max: 2.5 },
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

  /** What to send; a Finnish message when the form isn't right. */
  function request(): ObservationRequest | string {
    const at = day && time ? new Date(`${day}T${time}`).getTime() : NaN;
    if (Number.isNaN(at)) return "Valitse mittauksen päivä ja kellonaika.";
    if (at > Date.now() + 60_000) return "Mittausaika ei voi olla tulevaisuudessa.";
    const v = Number(value.replace(",", "."));
    const u = unitOf(unit);
    if (value.trim() === "" || !Number.isFinite(v) || v < 0 || v > u.max) return `Lukeman pitää olla 0–${String(u.max).replace(".", ",")} ${u.short}.`;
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
      message = editing ? "Mittaus päivitetty." : "Mittaus tallennettu.";
      resetForm();
      await load();
    } catch (err) {
      formError = err instanceof ApiError && err.code === "invalid_time" ? "Mittausaika ei kelpaa: se ei voi olla tulevaisuudessa eikä ennen vuotta 2015." : errorText(err);
    } finally {
      busy = false;
    }
  }

  async function remove(o: ObservationItem) {
    if (!(await ask({ text: `Poistetaanko mittaus ${when(o.measuredAt)}?`, ok: "Poista", danger: true }))) return;
    busy = true;
    try {
      await api.deleteObservation(o.id);
      if (editing?.id === o.id) resetForm();
      message = "Mittaus poistettu.";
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
      message = r.deleted === 1 ? "Poistettu 1 mittaus." : `Poistettu ${r.deleted} mittausta.`;
      deleteText = "";
      resetForm();
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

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
          ? "Arviosi lasketaan tästä eteenpäin taas oletusmallilla."
          : anyway
            ? "Oma malli on kokeilussa. Luvut muuttuvat mittausten myötä."
            : "Oma kalibroitu malli on käytössä.";
    } catch (err) {
      modelError = errorText(err);
      await load(); // the radio buttons back to what is in use
    } finally {
      modelBusy = false;
    }
  }
  const factorText = (f: number) => f.toLocaleString("fi-FI", { maximumFractionDigits: 3 });
  const percentText = (f: number) => pct.format(Math.round((f - 1) * 100));
  const rateText = (r: number) => r.toLocaleString("fi-FI", { minimumFractionDigits: 2, maximumFractionDigits: 3 });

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

  const n3 = new Intl.NumberFormat("fi-FI", { maximumFractionDigits: 3 });
  const pct = new Intl.NumberFormat("fi-FI", { maximumFractionDigits: 0, signDisplay: "exceptZero" });
  const signed = (v: number) => (v > 0.0005 ? "+" : v < -0.0005 ? "−" : "±") + permille(Math.abs(v));
  const when = (ms: number) => `${new Date(ms).toLocaleDateString("fi-FI", { weekday: "short", day: "numeric", month: "numeric", year: "numeric" })} klo ${clock(ms)}`;
  const reading = (o: ObservationItem) => `${n3.format(o.value)} ${unitOf(o.unit).short}`;
  const phaseText = { absorption: "imeytymässä (arvio nousi)", elimination: "palamassa (arvio laski)" } as const;
  const isoDay = (ms: number) => dayAndTime(ms).day;
  const sessionLink = (o: ObservationItem) =>
    o.session ? `/logbook?range=custom&from=${isoDay(o.session.start)}&to=${isoDay(o.measuredAt)}` : "/logbook";
  const main = (o: ObservationItem): CalibrationComparison | undefined => o.comparisons[0];

  const stat = (s: ErrorStats, pick: keyof Omit<ErrorStats, "n">) => {
    const v = s[pick];
    return v === null ? "–" : pick === "meanError" ? signed(v) : permille(v);
  };
  const statSub = (s: ErrorStats, min: number) => (s.meanAbsoluteError === null ? `${s.n === 1 ? "1 mittaus" : `${s.n} mittausta`}, vähintään ${min} tarvitaan` : `${s.n} mittauksesta`);

  const comparable = $derived(view ? view.observations.filter((o) => main(o)?.status === "ok") : []);
  const tip = (o: ObservationItem) => {
    const c = main(o)!;
    return [when(o.measuredAt), `Mittaus ${permille(o.permille)} ‰`, `Arvio ${permille(c.estimate!)} ‰`, `Ero ${signed(c.difference!)} ‰`];
  };
  const overTime = $derived<PlotPoint[]>(
    [...comparable].reverse().map((o) => ({ key: o.id, x: o.measuredAt, y: main(o)!.difference!, phase: main(o)!.phase, lines: tip(o) })),
  );
  const versus = $derived<PlotPoint[]>(
    comparable.map((o) => ({ key: o.id, x: o.permille, y: main(o)!.estimate!, phase: main(o)!.phase, lines: tip(o) })),
  );
</script>

<svelte:head><title>Kalibrointi · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[46rem]">
    <div class="mb-5">
      <h1 use:largeTitle>Kalibrointi</h1>
      <p class="mt-1.5 mb-0 text-lg text-secondary">
        Tallenna alkometrin lukemia ja katso, miten ne vastaavat Bläkkiskilin arviota samalla hetkellä. Kokeellinen ominaisuus.
      </p>
    </div>

    <section class="card card-panel mb-4" aria-labelledby="limits">
      <h2 id="limits" class="mb-1.5 text-lg">Lue tämä ensin</h2>
      <p class="my-1.5">
        Alkometrin lukema on mittaus, Bläkkiskilin luku on laskennallinen arvio. Kumpikaan ei ole veren todellinen alkoholipitoisuus: kuluttaja-alkometrien
        tarkkuus vaihtelee, ja tulokseen vaikuttavat esimerkiksi kalibrointi, suussa oleva alkoholi (odota vähintään 15 minuuttia juomisen jälkeen), ajoitus ja
        oma elimistösi. Ero kertoo vain, kuinka kaukana luvut ovat toisistaan, ei kumpi on oikeassa.
      </p>
      <p class="my-1.5">
        <strong>Kumpikaan luku ei kerro, oletko ajokunnossa.</strong> Älä aja, jos olet juonut. Älä myöskään juo enempää mittausten takia: yksikin mittaus
        tavallisena iltana riittää.
      </p>
      <details class="mt-2">
        <summary class="cursor-pointer font-semibold">Miten vertailu lasketaan</summary>
        <ul class="mt-1.5 list-disc space-y-1 pl-5 text-secondary">
          <li>Arvio lasketaan mittaushetkelle niistä juomista, jotka on merkitty ennen mittausta. Myöhemmin juodut eivät vaikuta. Jos merkitset unohtuneen juoman
            jälkikäteen ennen mittausaikaa, vertailu päivittyy.</li>
          <li>Arviossa käytetään painoa, pituutta ja sukupuolta sellaisina kuin ne olivat mittausta lisätessä.</li>
          <li>Ero on arvio miinus mittaus: plus tarkoittaa, että arvio oli mittausta korkeampi. Suhteellinen ero näytetään vain, kun mittaus on vähintään 0,2 ‰.</li>
          <li>Prosentit muunnetaan promilleiksi kertomalla kymmenellä, mg/l uloshengitysilmaa suhteella {view?.breathRatio ?? 2100}:1 (laitteet käyttävät
            2000–2300:1). Lukema tallennetaan sellaisena kuin syötit sen.</li>
          <li>
            Laskentatapa näytetään jokaisen vertailun kohdalla.
            {#each view?.algorithms ?? [] as a (a.id + a.version)}<strong>{a.name} (versio {a.version}):</strong> {a.description}{/each}
            Vertailu tehdään aina oletusmallia vastaan, myös silloin, kun käytät omaa kalibroitua mallia (alla), joten siitä näkee, mistä oman mallin luvut on laskettu.
          </li>
        </ul>
      </details>
    </section>

    {#if error}<ErrorToast message={error} />{/if}
    {#if message}<p class="notice mb-4" role="status"><Icon name="check" /> <span>{message}</span></p>{/if}

    <form class="card card-panel mb-4 scroll-mt-4" bind:this={form} onsubmit={save} aria-labelledby="form-title">
      <h2 id="form-title" class="mb-1">{editing ? "Muokkaa mittausta" : "Lisää mittaus"}</h2>
      {#if !editing}<p class="mt-0 mb-2.5 text-[0.9rem] text-secondary">Telegramissa: lähetä botille esimerkiksi <code>/mittaus 0,45</code>.</p>{/if}
      <div class="mb-3 grid grid-cols-2 gap-3">
        <label class="grid gap-1.25">Päivä
          <TextField kind="date" bind:value={day} max={today} label="Mittauksen päivä (pp.kk.vvvv)" />
        </label>
        <label class="grid gap-1.25">Kellonaika
          <TextField kind="time" bind:value={time} label="Mittauksen kellonaika (hh.mm)" />
        </label>
      </div>
      <div class="mb-3 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
        <label class="grid gap-1.25">Lukema
          <input type="text" inputmode="decimal" bind:value placeholder={unit === "permille" ? "esim. 0,45" : unit === "percent" ? "esim. 0,045" : "esim. 0,21"} required autocomplete="off" />
        </label>
        <label class="grid gap-1.25">Yksikkö
          <select bind:value={unit}>
            {#each UNITS as u (u.id)}<option value={u.id}>{u.label}</option>{/each}
          </select>
        </label>
      </div>
      <div class="mb-3 grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
        <label class="grid gap-1.25">Alkometrin valmistaja <span class="text-sm text-secondary">(valinnainen)</span>
          <input type="text" bind:value={deviceMaker} maxlength="60" autocomplete="off" />
        </label>
        <label class="grid gap-1.25">Malli <span class="text-sm text-secondary">(valinnainen)</span>
          <input type="text" bind:value={deviceModel} maxlength="60" autocomplete="off" />
        </label>
      </div>
      <label class="mb-3 grid gap-1.25">Muistiinpanot <span class="text-sm text-secondary">(valinnainen, esim. kuinka kauan viimeisestä juomasta, söitkö)</span>
        <textarea rows="2" bind:value={notes} maxlength="500"></textarea>
      </label>
      <div class="flex flex-wrap items-center gap-3">
        <button class="btn btn-primary" type="submit" disabled={busy}><Icon name="check" /> {editing ? "Tallenna muutokset" : "Tallenna mittaus"}</button>
        {#if editing}<button class="btn" type="button" onclick={resetForm} disabled={busy}>Peru muokkaus</button>{/if}
        {#if formError}<ErrorToast message={formError} />{/if}
      </div>
    </form>

    {#if view}
      {@const s = view.summary}
      <section class="mb-4" aria-labelledby="summary">
        <h2 id="summary" class="mb-1">Yhteenveto</h2>
        <p class="mt-0 mb-2.5 text-secondary">
          Laskentatapa {s.algorithm.name} (versio {s.algorithm.version}). Virhe on arvio miinus mittaus. Luvut näytetään, kun vertailukelpoisia mittauksia on
          vähintään {s.minSample}{#if s.comparable > 0 && s.comparable < 10}; näin pienestä joukosta ne kertovat vielä vähän{/if}.
        </p>
        <div class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2.5" aria-live="polite">
          <Stat label="Mittauksia" value={s.observations} sub={s.comparable < s.observations ? `${s.comparable} vertailukelpoinen${s.comparable === 1 ? "" : "ta"}` : undefined} />
          <Stat label="Juomakertoja" value={s.sessions} sub="joilla mittauksia" />
          <Stat label="Keskivirhe" value={stat(s.all, "meanError")} unit={s.all.meanError === null ? undefined : "‰"} sub={statSub(s.all, s.minSample)} />
          <Stat label="Keskim. itseisvirhe" value={stat(s.all, "meanAbsoluteError")} unit={s.all.meanAbsoluteError === null ? undefined : "‰"} sub={statSub(s.all, s.minSample)} />
          <Stat label="Itseisvirheen mediaani" value={stat(s.all, "medianAbsoluteError")} unit={s.all.medianAbsoluteError === null ? undefined : "‰"} sub={statSub(s.all, s.minSample)} />
        </div>
        {#if s.comparable > 0}
          <table class="mt-3 w-full border-collapse text-[0.95rem] [&_:is(th,td)]:border-b [&_:is(th,td)]:border-line [&_:is(th,td)]:py-1.25 [&_:is(th,td)]:pr-2 [&_:is(th,td)]:text-left [&_td]:tabular-nums">
            <caption class="mb-1 text-left text-secondary">Arvion vaiheen mukaan: arvio vielä nousi (alkoholia imeytymässä) tai jo laski mittaushetkellä.</caption>
            <thead><tr><th>Vaihe</th><th>Mittauksia</th><th>Keskivirhe</th><th>Keskim. itseisvirhe</th></tr></thead>
            <tbody>
              {#each [{ name: "Imeytymässä", st: s.absorption }, { name: "Palamassa", st: s.elimination }] as { name, st } (name)}
                <tr><td>{name}</td><td>{st.n}</td><td>{stat(st, "meanError")}{st.meanError === null ? "" : " ‰"}</td><td>{stat(st, "meanAbsoluteError")}{st.meanAbsoluteError === null ? "" : " ‰"}</td></tr>
              {/each}
            </tbody>
          </table>
        {/if}
      </section>

      {#if comparable.length >= 2}
        <section class="card card-panel mb-4 grid gap-5" aria-label="Kuvaajat">
          <div>
            <h2 class="mb-1 text-lg">Ero ajan mittaan</h2>
            <p class="mt-0 mb-2 text-[0.9rem] text-secondary">Arvio miinus mittaus kunakin mittaushetkenä. Nollan yläpuolella arvio oli mittausta korkeampi, alapuolella matalampi.</p>
            <CalibrationPlot kind="time" points={overTime} label="Arvion ja mittauksen ero ajan mittaan" />
          </div>
          <div>
            <h2 class="mb-1 text-lg">Arvio ja mittaus</h2>
            <p class="mt-0 mb-2 text-[0.9rem] text-secondary">Viivan yläpuolella arvio oli mittausta korkeampi, alapuolella matalampi.</p>
            <CalibrationPlot kind="scatter" points={versus} label="Arvio mittauksen funktiona" />
          </div>
        </section>
      {/if}

      {@const m = view.model}
      {@const shown = m.inUse ?? m.fitted}
      {@const selectable = m.status === "ready" || m.canTry || m.choice === "calibrated"}
      <section class="card card-panel mb-4" aria-labelledby="model">
        <h2 id="model" class="mb-1.5">Oma kalibroitu malli</h2>
        <p class="my-1.5 text-secondary">Kaksi lukua sovitetaan mittauksiisi: kuinka paljon juomat nostavat promilleja ja kuinka nopeasti ne palavat.</p>

        {#if shown}
          <div class="my-3 grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2.5">
            <Stat label="Alkoholin kerroin" value={factorText(shown.doseFactor)} sub={`${percentText(shown.doseFactor)} % oletuksesta`} />
            <Stat label="Palaminen" value={rateText(shown.eliminationRate)} unit="‰/h" sub={`oletus ${rateText(m.defaults.eliminationRate)}`} />
            {#if m.cv}
              <Stat label="Virhe, oletus" value={permille(m.cv.default)} unit="‰" sub="keskimäärin" />
              <Stat label="Virhe, oma" value={permille(m.cv.calibrated)} unit="‰" sub="keskimäärin" />
            {/if}
          </div>
        {/if}

        {#if m.status === "need_more"}
          <p class="my-3">
            Varmistukseen tarvitaan vähintään {m.minSamples} sopivaa mittausta ainakin {m.minSessions} eri juomakerralta. Nyt: <strong>{m.samples}</strong>
            {m.samples === 1 ? "mittaus" : "mittausta"}, <strong>{m.sessions}</strong> {m.sessions === 1 ? "juomakerta" : "juomakertaa"}.{#if m.canTry}
              Voit silti kokeilla mallia jo nyt.{/if}
          </p>
        {:else if m.status === "no_better"}
          <p class="my-3">Oma malli ei vielä ole selvästi oletusta parempi. Lisää mittauksia eri juomakerroilta, tai kokeile mallia silti.</p>
        {/if}
        {#if m.bound === "low_dose"}
          <div class="my-3">
            <p class="m-0">
              <strong>Mittauksesi poikkeavat arvioista tavallista enemmän.</strong> Ne ovat toistuvasti pienempiä kuin arviot, eikä malli pysty korjaamaan eroa kokonaan. Oma malli
              oppii alkometrin lukemat sellaisinaan: jos alkometri näyttää liian pieniä lukemia, myös arviosi jäävät liian pieniksi.
            </p>
            <p class="mt-2 mb-0">Tarkista ennen mallin käyttöä:</p>
            <ul class="mt-1.5 list-disc space-y-1 pl-5">
              <li>että kaikki juomat on merkitty, myös ennen mittausta juodut</li>
              <li>että yksikkö (‰, % tai mg/l) on oikein</li>
              <li>että alkometri on kalibroitu eikä sen kenno ole kulunut. Jos mahdollista, vertaa toiseen alkometriin</li>
            </ul>
            <p class="mt-2 mb-0">Jos olet epävarma, pysy oletusmallissa. Kumpikaan malli ei kerro, oletko ajokunnossa.</p>
          </div>
        {:else if m.bound === "high_dose"}
          <p class="my-3">
            <strong>Mittauksesi poikkeavat arvioista tavallista enemmän.</strong> Ne ovat toistuvasti suurempia kuin arviot, eikä malli pysty korjaamaan eroa kokonaan. Yleisin syy on
            merkitsemättä jääneet juomat. Tarkista juomapäiväkirja ja alkometrin yksikkö. Malli nostaa arviotasi lukemien mukaan, joten virheelliset lukemat näkyvät myös ryhmissä.
          </p>
        {:else if m.bound === "burn"}
          <p class="my-3">
            <strong>Promillesi laskevat mittauksissa eri tahtia kuin arvio.</strong> Malli ei pysty korjaamaan eroa kokonaan. Illat voivat poiketa toisistaan (ruoka, juomatahti), joten
            lisää mittauksia eri illoilta ennen kuin luotat malliin.
          </p>
        {/if}

        <fieldset class="mt-3" disabled={modelBusy}>
          <legend class="mb-1.5 font-semibold">Promillearvioni lasketaan tästä eteenpäin</legend>
          <label class="flex items-center gap-2.5 py-1.25">
            <input type="radio" name="model" checked={m.choice === "default"} onchange={() => chooseModel("default")} />
            Oletusmallilla ({m.base.name} v{m.base.version})
          </label>
          <label class={["flex items-center gap-2.5 py-1.25", !selectable && "text-muted"]}>
            <input type="radio" name="model" checked={m.choice === "calibrated"} disabled={!selectable} onchange={() => chooseModel("calibrated")} />
            Omalla kalibroidulla mallilla{#if m.status !== "ready"}{" "}<span class="text-secondary">(kokeilu, ei vielä varmistettu)</span>{/if}
          </label>
        </fieldset>
        <p class="mt-1.5 mb-0 text-[0.9rem] text-secondary">
          {#if m.inUse}{m.status === "ready" ? "Käytössä" : "Kokeilussa"} {when(m.inUse.since)} alkaen. {:else if m.choice === "calibrated"}Otetaan käyttöön, kun malli on valmis. {/if}Valinta koskee
          arvioitasi kaikkialla, myös ryhmissä, mutta vain tästä eteenpäin. Kumpikaan malli ei kerro, oletko ajokunnossa.
        </p>
        {#if modelError}<ErrorToast message={modelError} />{/if}

        <details class="mt-2">
          <summary class="cursor-pointer font-semibold">Miten malli toimii</summary>
          <ul class="mt-1.5 list-disc space-y-1 pl-5 text-secondary">
            <li>
              Malli on {m.base.name}-laskenta (versio {m.base.version}), jossa juomien alkoholi kerrotaan kertoimella ja palaminen (oletus
              {rateText(m.defaults.eliminationRate)} ‰ tunnissa) korvataan omallasi. Muu laskenta pysyy samana.
            </li>
            <li>
              Mukaan lasketaan mittaukset, joiden aikaan arvio oli jo laskussa ja vähintään {permille(m.minEstimate)} ‰ ja viimeisestä juomasta oli kulunut ainakin
              {m.minMinutesAfterDrink} minuuttia.
            </li>
            <li>
              Kun mittauksia on vähän, luvut pysyvät lähellä oletusta. Yksittäinen poikkeava lukema tai yksi paljon mitattu juomakerta ei heilauta niitä paljon.
              Kerroin on välillä {factorText(m.ranges.doseFactor[0])}–{factorText(m.ranges.doseFactor[1])} ja palaminen
              {rateText(m.ranges.eliminationRate[0])}–{rateText(m.ranges.eliminationRate[1])} ‰ tunnissa.
            </li>
            <li>
              Virheet on laskettu jättämällä kukin juomakerta vuorollaan pois sovituksesta ja vertaamalla sen mittauksia malliin, joka sovitettiin ilman sitä. Malli on
              varmistettu, kun se on näin laskettuna vähintään {Math.round(m.minImprovement * 100)} % ja {permille(m.minImprovementAbs)} ‰ oletusta parempi. Sitä ennen
              sitä voi kokeilla, kun sopivia mittauksia on vähintään {m.minTrialSamples}.
            </li>
            <li>Luvut lasketaan uudelleen, kun lisäät tai muutat mittauksia tai juomia. Muutokset koskevat vain arvioita siitä eteenpäin; aiemmat pysyvät ennallaan.</li>
            <li>
              Malli mukautuu alkometrisi lukemiin: jos laite näyttää liian suuria tai pieniä lukemia, myös mallin arviot ovat liian suuria tai pieniä. Käytä samaa, hyvin
              toimivaa alkometriä.
            </li>
          </ul>
        </details>
      </section>

      <section class="mb-4" aria-labelledby="history">
        <h2 id="history" class="mb-2.5">Mittaukset</h2>
        <div class="grid gap-3">
          {#each view.observations as o (o.id)}
            {@const c = main(o)}
            <article class="card px-4 pt-3 pb-2" aria-labelledby="o{o.id}">
              <header class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 class="text-base first-letter:uppercase" id="o{o.id}">{when(o.measuredAt)}</h3>
                <span class="flex gap-1">
                  <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => edit(o)} aria-label="Muokkaa mittausta {when(o.measuredAt)}" title="Muokkaa"><Icon name="edit" /></button>
                  <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => remove(o)} aria-label="Poista mittaus {when(o.measuredAt)}" title="Poista"><Icon name="trash" /></button>
                </span>
              </header>
              <dl class="my-1.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 tabular-nums">
                <dt class="text-secondary">Alkometri (mittaus)</dt>
                <dd class="m-0 font-semibold">{reading(o)}{#if o.unit !== "permille"}{" "}<span class="font-normal text-secondary">≈ {permille(o.permille)} ‰</span>{/if}</dd>
                {#if c?.status === "ok"}
                  <dt class="text-secondary">Bläkkiskili (arvio)</dt>
                  <dd class="m-0">{permille(c.estimate!)} ‰ <span class="text-secondary">· {c.algorithm.name} v{c.algorithm.version}</span></dd>
                  <dt class="text-secondary">Ero (arvio − mittaus)</dt>
                  <dd class="m-0">{signed(c.difference!)} ‰{#if c.relative !== null} <span class="text-secondary">({pct.format(c.relative * 100)} %)</span>{/if}</dd>
                  {#if c.phase}
                    <dt class="text-secondary">Arvion vaihe</dt>
                    <dd class="m-0">{phaseText[c.phase]}</dd>
                  {/if}
                {:else}
                  <dt class="text-secondary">Bläkkiskili (arvio)</dt>
                  <dd class="m-0 text-secondary">Ei vertailua: 3 vuorokauden aikana ennen mittausta ei ole merkittyjä juomia, joten arviota ei voi laskea.</dd>
                {/if}
                <dt class="text-secondary">Juomakerta</dt>
                <dd class="m-0">
                  {#if o.session}
                    <a href={sessionLink(o)}>klo {clock(o.session.start)}–{clock(o.session.end)}, {o.session.drinks} {o.session.drinks === 1 ? "juoma" : "juomaa"} ennen mittausta</a>
                  {:else}
                    <span class="text-secondary">ei käynnissä</span>
                  {/if}
                </dd>
                {#if o.deviceMaker || o.deviceModel}
                  <dt class="text-secondary">Laite</dt>
                  <dd class="m-0">{[o.deviceMaker, o.deviceModel].filter(Boolean).join(" ")}</dd>
                {/if}
              </dl>
              {#if o.notes}<p class="my-1.5 whitespace-pre-line text-secondary">{o.notes}</p>{/if}
            </article>
          {:else}
            <p class="text-secondary">Ei vielä mittauksia. Lisää ensimmäinen yllä, kun mittaat seuraavan kerran.</p>
          {/each}
        </div>
      </section>

      <section class="card card-panel mb-4" aria-labelledby="research">
        <h2 id="research">Tutkimukseen osallistuminen</h2>
        <p class="text-secondary">
          Erillinen ja vapaaehtoinen valinta. Mittauksesi pysyvät yksityisinä tunnuksessasi joka tapauksessa.
          {#if !view.research.collecting}<strong class="text-fg">Tutkimusaineistoa ei tällä hetkellä kerätä.</strong>{/if}
        </p>
        <details>
          <summary class="cursor-pointer font-semibold">Lue, mihin ilmoittaudut (versio {view.research.version})</summary>
          {#each view.research.text as paragraph, i (i)}<p class="my-2">{paragraph}</p>{/each}
        </details>
        {#if view.research.consentedVersion && !view.research.consented}
          <p class="text-secondary">Hyväksyit aiemman version tekstistä. Se ei kata nykyistä tekstiä.</p>
        {/if}
        <div class="mt-3 flex flex-wrap items-center gap-3" aria-live="polite">
          {#if view.research.consented}
            <span><Icon name="check" /> Ilmoittauduit {new Date(view.research.consentedAt!).toLocaleDateString("fi-FI")}.</span>
            <button class="btn" disabled={researchBusy} onclick={() => setConsent(false)}>Peru ilmoittautuminen</button>
          {:else}
            <button class="btn" disabled={researchBusy} onclick={() => setConsent(true)}>Olen lukenut tekstin ja ilmoittaudun</button>
          {/if}
          {#if researchError}<ErrorToast message={researchError} />{/if}
        </div>
      </section>

      {#if view.observations.length > 0}
        <section class="card card-panel mb-4" aria-labelledby="delete-all">
          <h2 id="delete-all">Poista kaikki mittaukset</h2>
          <p class="text-secondary">Poistaa {view.observations.length === 1 ? "mittauksesi" : `kaikki ${view.observations.length} mittaustasi`} heti. Juomasi ja tunnuksesi säilyvät. Sitä ei voi perua.</p>
          <details>
            <summary class="cursor-pointer font-semibold">Haluan poistaa mittaukseni</summary>
            <form
              class="mt-3 grid max-w-[22rem] gap-3"
              onsubmit={(e) => {
                e.preventDefault();
                void removeAll();
              }}
            >
              <label class="grid gap-1.25">Kirjoita <strong>poista</strong> vahvistaaksesi
                <input type="text" bind:value={deleteText} autocomplete="off" />
              </label>
              <button class="btn btn-danger" type="submit" disabled={busy || deleteText.trim().toLowerCase() !== "poista"}>
                <Icon name="trash" /> Poista kaikki mittaukset
              </button>
            </form>
          </details>
        </section>
      {/if}
    {:else if !error}
      <p class="animate-fade-in-late text-secondary">Ladataan…</p>
    {/if}
  </div>
</main>

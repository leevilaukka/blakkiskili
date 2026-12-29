<!--
  An event's recap for the group's members (GET /api/groups/:id/event, src/lib/eventrecap.ts): a few
  full-screen cards turned by tapping, by themselves or with the arrow keys, in the manner of the
  year review (YearStory.svelte) but without its sounds, quips and counting. No names, ‰ or money.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { afterNavigate, goto } from "$app/navigation";
  import { page } from "$app/state";
  import type { GroupEventAnswer } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import CountUp from "#lib/components/ui/CountUp.svelte";
  import HourBars from "#lib/components/charts/HourBars.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import LoadingGlass from "#lib/components/ui/LoadingGlass.svelte";
  import { saveBlob } from "#lib/app/download.ts";
  import { clock } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";
  import { session } from "#lib/session.svelte.ts";
  import { showError } from "#lib/ui/toasts.svelte.ts";
  import { drawYearCard } from "#lib/year/yearcard.ts";

  const SLIDE_MS = 7000;
  const HOLD_MS = 220;
  const HOUR = 3_600_000;
  const id = page.params.id!;
  const still = reducedMotion();
  let answer = $state<GroupEventAnswer | null>(null);
  let error = $state("");
  let index = $state(0);
  let holding = $state(false);
  let paused = $state(false);
  let hidden = $state(false);
  let drawing = $state(false);

  const recap = $derived(answer?.recap ?? null);
  type Slide = "intro" | "amount" | "hours" | "top" | "summary";
  const slides = $derived<Slide[]>(recap ? ["intro", "amount", ...(recap.busiestHour ? (["hours"] as const) : []), ...(recap.top.length ? (["top"] as const) : []), "summary"] : []);
  const slide = $derived(slides[index]);
  const BACKGROUNDS: Record<Slide, string> = {
    intro: "from-[#e51b15] via-[#960f0f] to-[#3b0008]",
    amount: "from-[#d97706] via-[#c2410c] to-[#7c1d06]",
    hours: "from-[#312e81] via-[#1e1b4b] to-[#020617]",
    top: "from-[#0f766e] via-[#065f46] to-[#022c22]",
    summary: "from-[#960f0f] via-[#52000a] to-[#1a0003]",
  };

  onMount(() => {
    api.groupEvent(id).then(
      (a) => (answer = a),
      (e) => {
        if (e instanceof ApiError && e.status === 404) return goto(`/groups/${id}`, { replaceState: true });
        error = errorText(e);
      },
    );
    return () => clearTimeout(holdTimer);
  });

  let cameFrom: string | null = null;
  afterNavigate(({ from }) => (cameFrom ??= from?.url.pathname ?? null));
  function close() {
    if (cameFrom) history.back();
    else void goto(`/groups/${id}`);
  }
  const next = () => void (index < slides.length - 1 && (index += 1));
  const prev = () => void (index > 0 && (index -= 1));

  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  function down() {
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => (holding = true), HOLD_MS);
  }
  function cancel() {
    clearTimeout(holdTimer);
    holding = false;
  }
  function up(e: PointerEvent) {
    const held = holding;
    cancel();
    if (held) return;
    if (e.clientX < window.innerWidth * 0.3) prev();
    else next();
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowRight") next();
    else if (e.key === "ArrowLeft") prev();
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
  }

  const whole = (n: number) => Math.round(n).toLocaleString(intlLocale());
  const tenth = (n: number) => n.toLocaleString(intlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const day = (ms: number) => new Date(ms).toLocaleDateString(intlLocale(), { day: "numeric", month: "numeric" });
  /** "30.12.", or "30.12. – 2.1." when it went on past the next noon. */
  const dates = $derived(recap ? (recap.to - recap.from > 24 * HOUR ? `${day(recap.from)} – ${day(recap.to)}` : day(recap.from)) : "");
  const span = (start: number) => ({ from: clock(start), to: clock(start + HOUR) });
  const stats = $derived(
    recap
      ? [
          { label: T.party.stats.drinks, value: whole(recap.drinks) },
          { label: T.party.stats.std, value: whole(recap.standardDrinks) },
          { label: T.party.stats.people, value: whole(recap.people) },
          { label: T.party.stats.distinct, value: whole(recap.distinct) },
        ]
      : [],
  );
  const lines = $derived(
    [
      { label: T.party.summary_busiest, value: recap?.busiestHour && `${clock(recap.busiestHour.start)}–${clock(recap.busiestHour.start + HOUR)}` },
      { label: T.party.summary_top, value: recap?.top[0]?.name },
    ].filter((l): l is { label: string; value: string } => !!l.value),
  );

  /** The summary as a picture; not in the Telegram Mini App, whose webview can't take a file. */
  async function share() {
    if (!answer || drawing) return;
    drawing = true;
    try {
      const blob = await drawYearCard({ kicker: answer.name, year: dates, stats, lines, footer: location.host });
      const file = new File([blob], T.party.recap_file, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: answer.name });
          return;
        } catch (e) {
          if ((e as DOMException).name === "AbortError") return;
        }
      }
      saveBlob(file, file.name); // no share sheet, or it refused after the wait for the picture
    } catch (e) {
      showError(errorText(e));
    } finally {
      drawing = false;
    }
  }
</script>

<svelte:window {onkeydown} />
<svelte:document onvisibilitychange={() => (hidden = document.hidden)} />
<svelte:head><title>{T.party.recap_title}{answer ? ` · ${answer.name}` : ""} · Bläkkiskili</title></svelte:head>

<div class="fixed inset-0 z-[35] overflow-hidden bg-[#1a0003] text-white select-none forced-color-adjust-none" role="region" aria-label={T.party.recap_title} aria-roledescription="carousel">
  {#each slides as s, i (s)}
    <div class={["absolute inset-0 bg-linear-to-br transition-opacity duration-700", BACKGROUNDS[s], i === index ? "opacity-100" : "opacity-0"]}></div>
  {/each}
  {#if slides.length}
    <div class="absolute inset-0 touch-manipulation" aria-hidden="true" onpointerdown={down} onpointerup={up} onpointercancel={cancel} onpointerleave={cancel} oncontextmenu={(e) => e.preventDefault()}></div>
  {/if}

  <div class="pointer-events-none relative mx-auto flex h-full max-w-lg flex-col px-6 pt-[calc(var(--inset-top)+0.75rem)] pb-[calc(var(--inset-bottom)+1.25rem)]">
    <div class="flex gap-1" aria-hidden="true">
      {#each slides as s, i (s)}
        <span class="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
          {#if i < index || (i === index && (still || i === slides.length - 1))}
            <span class="block h-full bg-white"></span>
          {:else if i === index}
            <span class={["block h-full origin-left animate-story-fill bg-white", (holding || paused || hidden) && "[animation-play-state:paused]"]} style:--story-ms="{SLIDE_MS}ms" onanimationend={next}></span>
          {/if}
        </span>
      {/each}
    </div>
    <div class="mt-3 flex items-center gap-1">
      <img class="mr-1 size-8 rounded-md" src="/kili-head-96.jpg" alt="" width="32" height="32" />
      <span class="mr-auto min-w-0 truncate font-bold">{answer?.name ?? ""}</span>
      {#if slides.length}
        <span class="sr-only" aria-live="polite">{fill(T.year.slide, { n: index + 1, total: slides.length })}</span>
        <button class="pointer-events-auto grid size-10 place-items-center rounded-full text-xl text-white hover:bg-white/15 max-[40rem]:sr-only" onclick={prev} disabled={index === 0} aria-label={T.year.prev}>‹</button>
        <button class="pointer-events-auto grid size-10 place-items-center rounded-full text-xl text-white hover:bg-white/15 max-[40rem]:sr-only" onclick={next} disabled={index === slides.length - 1} aria-label={T.year.next}>›</button>
        {#if !still && index < slides.length - 1}
          <button class="pointer-events-auto grid size-10 place-items-center rounded-full font-bold text-white hover:bg-white/15" onclick={() => (paused = !paused)} aria-label={paused ? T.year.play : T.year.pause}>
            <span aria-hidden="true">{paused ? "▶" : "❚❚"}</span>
          </button>
        {/if}
      {/if}
      <button class="pointer-events-auto grid size-10 place-items-center rounded-full text-white hover:bg-white/15" onclick={close} aria-label={T.year.close}><Icon name="x" /></button>
    </div>

    <div class="flex min-h-0 flex-1 flex-col justify-center">
      {#if !answer}
        {#if error}<p class="text-center text-lg">{error}</p>
        {:else}<div class="grid animate-fade-in-late justify-items-center gap-3 text-center text-lg opacity-80"><LoadingGlass /><p class="m-0">{T.loading.event}</p></div>{/if}
      {:else if !recap}
        <section class="flex flex-col items-start gap-4">
          <p class="animate-story-zoom text-[5rem] leading-none" aria-hidden="true">🫖</p>
          <p class="animate-story-in text-xl">
            {!answer.event ? T.party.recap_none : answer.event.to > Date.now() ? T.party.recap_not_over : fill(T.party.recap_few, { n: answer.minPeople })}
          </p>
          <a class="btn pointer-events-auto border-white bg-white text-[#52000a]" href="/groups/{id}">{T.party.recap_back}</a>
        </section>
      {:else}
        {@const r = recap}
        {#key slide}
          <section class="flex flex-col gap-4" aria-roledescription="slide">
            {#if slide === "intro"}
              <p class="animate-story-in text-lg font-bold tracking-wide uppercase opacity-80">{T.party.recap_kicker}</p>
              <h1 class="animate-story-zoom text-[3.4rem] leading-[1.02] font-bold tracking-tighter wrap-anywhere [animation-delay:150ms]">{answer.name}</h1>
              <p class="animate-story-in text-2xl font-bold [animation-delay:500ms]">{dates}</p>
              <p class="animate-story-in text-lg opacity-90 [animation-delay:700ms]">{T.party.recap_intro}</p>
              <p class="mt-8 animate-story-in text-sm opacity-70 [animation-delay:1400ms]">{T.year.hint}</p>
            {:else if slide === "amount"}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.party.recap_amount}</p>
              <p class="animate-story-zoom text-[6rem] leading-none font-bold tracking-tighter [animation-delay:150ms]"><CountUp value={r.drinks} format={whole} /></p>
              <p class="animate-story-in text-3xl font-bold [animation-delay:300ms]">{T.party.recap_unit(r.drinks)}</p>
              <p class="animate-story-in text-xl [animation-delay:1100ms]">{fill(T.party.recap_std, { std: tenth(r.standardDrinks) })}</p>
              <p class="animate-story-in text-xl [animation-delay:1500ms]">{T.party.recap_people(r.people)}</p>
            {:else if slide === "hours" && r.busiestHour}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.party.recap_hours}</p>
              <h1 class="animate-story-in text-3xl leading-tight font-bold [animation-delay:150ms]">{fill(T.party.recap_busiest, span(r.busiestHour.start))}</h1>
              <HourBars recap={r} bar="bg-white/40" top="bg-white" class="mt-4 h-56" />
              <p class="animate-story-in text-lg opacity-90 [animation-delay:1400ms]">{T.party.recap_busiest_drinks(r.busiestHour.drinks)}</p>
            {:else if slide === "top"}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.party.recap_top}</p>
              <ol class="flex flex-col gap-3">
                {#each r.top as t, i (t.name)}
                  <li class="animate-story-in [animation-delay:calc(200ms_+_var(--i)*180ms)]" style:--i={i}>
                    <div class="flex items-baseline justify-between gap-3">
                      <span class={["min-w-0 font-bold wrap-anywhere", i === 0 && "text-2xl leading-tight"]}>{t.name}</span>
                      <span class="shrink-0 text-sm opacity-85">{T.party.recap_top_people(t.people)}</span>
                    </div>
                    <span class="mt-1 block h-1.5 w-[calc(var(--w)*100%)] origin-left animate-grow-x rounded-full bg-white/70 [animation-delay:calc(400ms_+_var(--i)*180ms)]" style:--w={t.people / r.top[0]!.people}></span>
                  </li>
                {/each}
              </ol>
              <p class="animate-story-in text-lg opacity-90 [animation-delay:1400ms]">{T.party.recap_distinct(r.distinct)}</p>
            {:else}
              <p class="animate-story-in text-lg font-bold opacity-85">{answer.name} · {dates}</p>
              <dl class="grid grid-cols-2 gap-2.5">
                {#each stats as s, i (s.label)}
                  <div class="flex animate-story-in flex-col-reverse rounded-xl bg-white/12 px-4 py-3 [animation-delay:calc(100ms_+_var(--i)*90ms)]" style:--i={i}>
                    <dt class="text-sm opacity-85">{s.label}</dt>
                    <dd class="text-[2rem] leading-tight font-bold">{s.value}</dd>
                  </div>
                {/each}
              </dl>
              <dl class="flex animate-story-in flex-col gap-2 [animation-delay:500ms]">
                {#each lines as l (l.label)}
                  <div><dt class="text-sm opacity-80">{l.label}</dt><dd class="truncate text-lg font-bold">{l.value}</dd></div>
                {/each}
              </dl>
              <p class="animate-story-in text-xl font-bold [animation-delay:600ms]">{T.party.recap_thanks}</p>
              <div class="pointer-events-auto flex animate-story-in flex-wrap gap-2 [animation-delay:700ms]">
                {#if !session.miniApp}
                  <button class="btn border-white bg-white text-[#52000a] hover:bg-white/90" disabled={drawing} onclick={share}><Icon name="share" />{drawing ? T.year.drawing : T.year.share}</button>
                {/if}
                <button class="btn border-white/50 bg-transparent text-white hover:bg-white/15" onclick={() => (index = 0)}><Icon name="repeat" />{T.year.replay}</button>
              </div>
            {/if}
          </section>
        {/key}
      {/if}
    </div>
  </div>
</div>

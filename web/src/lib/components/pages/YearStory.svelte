<!--
  The year review: the account's year in drinks as full-screen cards, one after another like a
  phone's stories. The server works the numbers out when asked (GET /api/year/:year,
  src/lib/yearreview.ts; a local account's browser does the same), and nothing is kept. A tap on
  the right goes on, on the left back; holding pauses, and each card moves on by itself after
  SLIDE_MS (not with less motion, where the person taps). The last card sums it up and can be
  shared as a picture drawn in the browser (#lib/year/yearcard.ts). No money and no ‰: see yearreview.ts.
  With `group` it is that group's year instead (GET /api/groups/:id/year/:year, src/lib/groupyear.ts):
  the same cards told of the members together, without names; `g` is set and `review` is its numbers
  in the personal review's shape (asReview).
  Sound effects, off until turned on with the speaker button, are #lib/year/yearsound.ts.
-->
<script lang="ts">
  import LoadingGlass from "#lib/components/ui/LoadingGlass.svelte";
  import { onMount, untrack } from "svelte";
  import { afterNavigate, goto } from "$app/navigation";
  import { page } from "$app/state";
  import type { GroupYear, GroupYearAnswer, YearReview, YearReviewEvent } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import CountUp from "#lib/components/ui/CountUp.svelte";
  import { saveBlob } from "#lib/app/download.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { haptic } from "#lib/app/miniapp.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";
  import { session } from "#lib/session.svelte.ts";
  import { showError } from "#lib/ui/toasts.svelte.ts";
  import { asReview, change, dayDate, groupQuipOf, groupSlidesOf, groupType, KIND_COLORS, KIND_EMOJI, markSeen, persona, pie, PIZZA_KCAL, quipOf, slidesOf, yearOver, type SlideId } from "#lib/year/year.ts";
  import { drawYearCard } from "#lib/year/yearcard.ts";
  import { YearSound } from "#lib/year/yearsound.ts";

  let { group }: { group?: string } = $props();

  const SLIDE_MS = 7000;
  /** The drink-type ring: radius and length in the SVG's units (viewBox 0 0 200 200). */
  const RING_R = 78;
  const RING = 2 * Math.PI * RING_R;
  /** The energy card draws at most this many pizzas (smaller past 30); the rest is "+n". */
  const PIZZAS_SHOWN = 60;
  /** A group's drinks card draws a glass for each member, at most this many; the rest is "+n". */
  const GLASSES_SHOWN = 20;
  /** A press longer than this pauses instead of turning the card. */
  const HOLD_MS = 220;

  /** ?y=, else this year in December and last year before that. */
  function initialYear(): number {
    const now = new Date();
    const asked = Number(page.url.searchParams.get("y"));
    if (Number.isInteger(asked) && asked >= 2000 && asked <= now.getFullYear()) return asked;
    return now.getMonth() === 11 ? now.getFullYear() : now.getFullYear() - 1;
  }

  let year = $state(initialYear());
  // svelte-ignore state_referenced_locally (a page shows one group)
  const cacheKey = (y: number) => (group ? `group-year:${group}:${y}` : `year:${y}`);
  /** The group's answer as kept or fetched; `review` follows from it. */
  let answer = $state<GroupYearAnswer | null>(group ? (cached<GroupYearAnswer>(cacheKey(initialYear())) ?? null) : null);
  let personal = $state<YearReview | null>(group ? null : (cached<YearReview>(cacheKey(initialYear())) ?? null));
  const g = $derived<GroupYear | null>(answer?.review ?? null);
  const review = $derived(g ? asReview(g, answer!.years) : personal);
  const groupName = $derived(answer?.name ?? T.group.group);
  let error = $state("");
  let index = $state(0);
  let paused = $state(false);
  let holding = $state(false);
  let hidden = $state(false);
  const still = reducedMotion();

  const slides = $derived<SlideId[]>(answer ? (g ? groupSlidesOf(g) : ["empty"]) : review ? slidesOf(review) : []);
  const slide = $derived<SlideId | undefined>(slides[index]);
  const type = $derived.by(() => {
    if (g) {
      const { id, ...rest } = groupType(g);
      return { ...rest, ...T.year.group.types[id] };
    }
    if (!review) return null;
    const { id, ...rest } = persona(review);
    return { ...rest, tune: id, ...T.year.personas[id] };
  });
  const running = $derived(!paused && !holding && !hidden);
  /** The card's quip, if its numbers call for one and the language has it (some are Finnish only). */
  const quip = $derived.by(() => {
    const id = !review || !slide ? null : g ? groupQuipOf(slide, g) : quipOf(slide, review);
    return id ? T.year.quips[id] || null : null;
  });

  async function load(y: number, fallback: boolean) {
    error = "";
    try {
      if (group) {
        const a = await api.groupYear(group, y);
        // Too few drank that year, but there is one with enough: the newest of them instead.
        if (fallback && !a.review && a.years.length > 0) return load(a.years[0]!, false);
        year = a.year;
        answer = keep(cacheKey(a.year), a);
        index = 0;
        paused = false;
        return;
      }
      const r = await api.year(y);
      // Nothing that year, but other years have drinks: the newest of them instead.
      if (fallback && r.drinks === 0 && r.years.length > 0 && !r.years.includes(y)) return load(r.years[0]!, false);
      year = r.year;
      personal = keep(cacheKey(r.year), r);
      if (yearOver(r.year, new Date())) markSeen(r.year);
      index = 0;
      paused = false;
    } catch (e) {
      // Not in the group (the link in its chat reaches everyone there): its page offers joining.
      if (group && e instanceof ApiError && e.status === 404) return goto(`/groups/${group}`, { replaceState: true });
      error = errorText(e);
    }
  }
  onMount(() => void load(year, !page.url.searchParams.has("y")));

  // Each card's sound cue, once as it comes on screen (a fresh answer for the same card doesn't
  // replay it). Nothing is heard until a tap or key has unlocked the audio (the window's capture
  // listeners below, which run before the tap turns the card).
  const sound = new YearSound();
  let soundOn = $state(sound.enabled);
  onMount(() => () => sound.close());
  let heardIndex = 0;
  $effect(() => {
    const s = slide;
    void year;
    untrack(() => {
      if (s && review) sound.card(s, review, { index, back: index < heardIndex, still, quip: quip !== null, tune: type?.tune ?? "steady" });
      heardIndex = index;
    });
  });
  function toggleSound() {
    soundOn = !soundOn;
    sound.set(soundOn);
  }

  // Counted for the admin page as daily totals without who (POST /api/year/:year/event): once per
  // browser, year and event, which this browser remembers itself. Only years with drinks, and only
  // once the year is over: a look at it in December is a preview, and counting it would leave the
  // browser uncounted when it comes back for the finished year. A group's review is counted apart,
  // once whichever group it was: neither the server nor this browser notes which.
  function track(year: number, event: YearReviewEvent) {
    const key = `kili-${group ? "group-year" : "year"}-${year}-${event}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      return; // no storage: it would be counted on every visit
    }
    api.yearEvent(year, event, !!group).catch(() => {});
  }
  $effect(() => {
    if (!review || review.drinks === 0 || slides.length < 2 || !yearOver(review.year, new Date())) return;
    track(review.year, "opened");
    if (index === slides.length - 1) track(review.year, "finished");
  });

  // Back to where the person came from, or home when the review was opened from a link.
  let cameFrom: string | null = null;
  afterNavigate(({ from }) => (cameFrom ??= from?.url.pathname ?? null));
  function close() {
    if (cameFrom) history.back();
    else void goto(group ? `/groups/${group}` : "/");
  }

  function next() {
    if (index < slides.length - 1) index += 1;
  }
  function prev() {
    if (index > 0) index -= 1;
  }

  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  function down() {
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => (holding = true), HOLD_MS);
  }
  function up(e: PointerEvent) {
    clearTimeout(holdTimer);
    if (holding) {
      holding = false;
      return;
    }
    if (e.clientX < window.innerWidth * 0.3) prev();
    else next();
  }
  function cancel() {
    clearTimeout(holdTimer);
    holding = false;
  }

  function onkeydown(e: KeyboardEvent) {
    const target = e.target instanceof Element ? e.target : null;
    if (e.ctrlKey || e.metaKey || e.altKey || target?.closest("input, textarea")) return;
    if (e.key === "ArrowRight") next();
    else if (e.key === "ArrowLeft") prev();
    else if (e.key === "Escape") close();
    else if (e.key === " " && !target?.closest("button, a")) paused = !paused;
    else return;
    e.preventDefault();
  }

  // Numbers and dates as shown.
  const whole = (n: number) => Math.round(n).toLocaleString(intlLocale());
  /** 54 → "54 %" ("54%" in English). */
  const percent = (n: number) => (Math.round(n) / 100).toLocaleString(intlLocale(), { style: "percent", maximumFractionDigits: 0 });
  const tenth = (n: number) => n.toLocaleString(intlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const longDay = (iso: string) => dayDate(iso).toLocaleDateString(intlLocale(), { day: "numeric", month: "long", timeZone: "UTC" });
  const monthName = (i: number) => new Date(Date.UTC(2024, i, 15)).toLocaleDateString(intlLocale(), { month: "long", timeZone: "UTC" });
  const monthLetter = (i: number) => new Date(Date.UTC(2024, i, 15)).toLocaleDateString(intlLocale(), { month: "narrow", timeZone: "UTC" });
  /** 1 January 2024 was a Monday. */
  const weekdayName = (i: number) => new Date(Date.UTC(2024, 0, 1 + i, 12)).toLocaleDateString(intlLocale(), { weekday: "long", timeZone: "UTC" });
  const clockOf = (hours: number, minutes = 0) => new Date(2024, 0, 1, hours, minutes).toLocaleTimeString(intlLocale(), { hour: "2-digit", minute: "2-digit" });
  const clockText = (hhmm: string) => clockOf(Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
  const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase(intlLocale()) + s.slice(1);
  const maxIndex = (list: number[]) => list.indexOf(Math.max(...list));
  /** A drink's own emoji when its name starts with one, else glasses. */
  const emojiOf = (name: string) => /^\p{Extended_Pictographic}/u.exec(name)?.[0] ?? "🍻";
  const withoutEmoji = (name: string) => name.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "");

  /** The year's days as squares, Monday on top; blanks before 1 January. */
  const calendar = $derived.by(() => {
    if (!review) return [];
    const offset = (dayDate(`${review.year}-01-01`).getUTCDay() + 6) % 7;
    return [...Array<number | null>(offset).fill(null), ...review.perDay.map((n, i) => (i < review!.days ? n : -1))];
  });
  const dayLevel = (n: number | null) =>
    n === null ? "invisible" : n < 0 ? "bg-white/5" : n === 0 ? "bg-white/15" : n <= 2 ? "bg-white/45" : n <= 5 ? "bg-white/75" : "bg-white";

  /** A night's square by how many of the most that ever drank at once did. */
  const nightLevel = (n: number | null, most: number) =>
    n === null ? "invisible" : n < 0 ? "bg-white/5" : n === 0 ? "bg-white/15" : n / most <= 0.34 ? "bg-white/45" : n / most <= 0.67 ? "bg-white/75" : "bg-white";

  const BACKGROUNDS: Record<SlideId, string> = {
    intro: "from-[#e51b15] via-[#960f0f] to-[#3b0008]",
    empty: "from-[#334155] to-[#0f172a]",
    drinks: "from-[#d97706] via-[#c2410c] to-[#7c1d06]",
    nights: "from-[#6d28d9] via-[#312e81] to-[#0b0a24]",
    sober: "from-[#0f766e] via-[#065f46] to-[#022c22]",
    months: "from-[#0369a1] via-[#0c4a6e] to-[#082032]",
    week: "from-[#e11d48] via-[#9f1239] to-[#4c0519]",
    kinds: "from-[#3f3f46] via-[#18181b] to-[#09090b]",
    top: "from-[#b45309] via-[#92400e] to-[#3f1d06]",
    big: "from-[#bf1616] via-[#7f0b0b] to-[#2a0005]",
    late: "from-[#312e81] via-[#1e1b4b] to-[#020617]",
    energy: "from-[#c2410c] via-[#9a3412] to-[#431407]",
    compare: "from-[#4338ca] via-[#1e3a8a] to-[#0b1437]",
    persona: "from-[#a21caf] via-[#701a75] to-[#2e0730]",
    summary: "from-[#960f0f] via-[#52000a] to-[#1a0003]",
  };

  const summaryTitle = $derived(g ? `${groupName} ${g.year}` : fill(T.year.summary_kicker, { year }));
  /** What the summary card and the picture say under the numbers. */
  const summaryLines = $derived(
    [
      { label: T.year.group.summary.night, value: g?.sharedNight && longDay(g.sharedNight.date) },
      { label: g ? T.year.group.summary.top : T.year.summary.top, value: review?.top[0]?.name },
      { label: g ? T.year.group.summary.type : T.year.summary.persona, value: type && `${type.emoji} ${type.title}` },
    ].filter((l): l is { label: string; value: string } => !!l.value),
  );

  // Sharing the summary as a picture (not in the Telegram Mini App, whose webview can't take a file).
  const canShare = $derived(!session.miniApp);
  /** The top drink's Alko photo didn't load: its emoji instead. */
  let noPhoto = $state(false);
  let drawing = $state(false);
  let ready = $state<File | null>(null);
  async function share() {
    if (!review || !type || drawing) return;
    drawing = true;
    try {
      const file =
        ready ??
        new File(
          [
            await drawYearCard({
              kicker: g ? groupName : T.year.title,
              year: String(review.year),
              stats: [
                { label: T.year.summary.drinks, value: whole(review.drinks) },
                { label: T.year.summary.std, value: whole(review.standardDrinks) },
                { label: T.year.summary.nights, value: whole(review.nights) },
                g ? { label: T.year.group.summary.people, value: whole(g.people) } : { label: T.year.summary.sober, value: whole(review.days - review.drinkingDays) },
              ],
              lines: summaryLines,
              footer: location.host,
            }),
          ],
          fill(T.year.file, { year: review.year }),
          { type: "image/png" },
        );
      ready = null;
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: summaryTitle });
          haptic("success");
          track(review.year, "shared");
        } catch (e) {
          const name = (e as DOMException).name;
          // Safari may refuse after the wait for the picture: offer it again, ready, for one more tap.
          if (name === "NotAllowedError") ready = file;
          else if (name !== "AbortError") throw e;
        }
      } else {
        saveBlob(file, file.name);
        track(review.year, "shared");
      }
    } catch (e) {
      showError(errorText(e));
    } finally {
      drawing = false;
    }
  }

  function openYear(y: number) {
    if (group) answer = cached<GroupYearAnswer>(cacheKey(y)) ?? answer;
    else personal = cached<YearReview>(cacheKey(y)) ?? personal;
    void load(y, false);
    void goto(`${group ? `/groups/${group}` : ""}/year?y=${y}`, { replaceState: true });
  }
</script>

<svelte:window {onkeydown} onpointerupcapture={() => sound.unlock()} ontouchendcapture={() => sound.unlock()} onkeydowncapture={() => sound.unlock()} />
<svelte:document
  onvisibilitychange={() => {
    hidden = document.hidden;
    sound.setHidden(hidden);
  }}
/>
<svelte:head><title>{T.year.title}{answer ? ` · ${groupName}` : ""} · Bläkkiskili</title></svelte:head>

<div class="fixed inset-0 z-[35] overflow-hidden bg-[#1a0003] text-white select-none forced-color-adjust-none" role="region" aria-label={T.year.title} aria-roledescription="carousel">
  <!-- each card's colours, cross-fading into the next -->
  {#each slides as s, i (s)}
    <div class={["absolute inset-0 bg-linear-to-br transition-opacity duration-700", BACKGROUNDS[s], i === index ? "opacity-100" : "opacity-0"]}></div>
  {/each}
  <div class="pointer-events-none absolute -top-[20vmax] -right-[20vmax] size-[60vmax] animate-drift rounded-full bg-white/10 blur-3xl"></div>
  <div class="pointer-events-none absolute -bottom-[25vmax] -left-[20vmax] size-[55vmax] animate-drift rounded-full bg-[#ffbe78]/10 blur-3xl [animation-delay:-4s]"></div>

  <!-- taps and holds anywhere a card has no button of its own -->
  {#if slides.length > 1}
    <div class="absolute inset-0 touch-manipulation" aria-hidden="true" onpointerdown={down} onpointerup={up} onpointercancel={cancel} onpointerleave={cancel} oncontextmenu={(e) => e.preventDefault()}></div>
  {/if}

  <div class="pointer-events-none relative mx-auto flex h-full max-w-lg flex-col px-6 pt-[calc(var(--inset-top)+0.75rem)] pb-[calc(var(--inset-bottom)+1.25rem)]">
    {#if slides.length > 1}
      <div class="flex gap-1" aria-hidden="true">
        {#each slides as s, i (s)}
          <span class="h-[3px] flex-1 overflow-hidden rounded-full bg-white/30">
            {#if i < index || (i === index && (still || i === slides.length - 1))}
              <span class="block h-full bg-white"></span>
            {:else if i === index}
              {#key `${year}:${index}`}
                <span
                  class={["block h-full origin-left animate-story-fill bg-white", !running && "[animation-play-state:paused]"]}
                  style:--story-ms="{SLIDE_MS}ms"
                  onanimationend={next}
                ></span>
              {/key}
            {/if}
          </span>
        {/each}
      </div>
    {/if}

    <div class="mt-3 flex items-center gap-2">
      <img class="size-8 rounded-md" src="/kili-head-96.jpg" alt="" width="32" height="32" />
      <span class="mr-auto font-bold">{review ? review.year : year}</span>
      {#if slides.length > 1}
        <span class="sr-only" aria-live="polite">{fill(T.year.slide, { n: index + 1, total: slides.length })}</span>
        <button class="pointer-events-auto grid size-10 place-items-center rounded-full text-white hover:bg-white/15 max-[40rem]:sr-only" onclick={prev} disabled={index === 0} aria-label={T.year.prev}>
          <span class="text-xl leading-none" aria-hidden="true">‹</span>
        </button>
        <button class="pointer-events-auto grid size-10 place-items-center rounded-full text-white hover:bg-white/15 max-[40rem]:sr-only" onclick={next} disabled={index === slides.length - 1} aria-label={T.year.next}>
          <span class="text-xl leading-none" aria-hidden="true">›</span>
        </button>
        {#if !still && index < slides.length - 1}
          <button class="pointer-events-auto grid size-10 place-items-center rounded-full text-white hover:bg-white/15" onclick={() => (paused = !paused)} aria-label={paused ? T.year.play : T.year.pause} aria-pressed={paused}>
            <span class="text-base leading-none font-bold" aria-hidden="true">{paused ? "▶" : "❚❚"}</span>
          </button>
        {/if}
      {/if}
      {#if slides.length > 1}
        <button class="pointer-events-auto grid size-10 place-items-center rounded-full text-white hover:bg-white/15" onclick={toggleSound} aria-label={T.year.sound} aria-pressed={soundOn}>
          <Icon name={soundOn ? "volume" : "volume-off"} />
        </button>
      {/if}
      <button class="pointer-events-auto grid size-10 place-items-center rounded-full text-white hover:bg-white/15" onclick={close} aria-label={T.year.close}>
        <Icon name="x" />
      </button>
    </div>

    <div class="flex min-h-0 flex-1 flex-col justify-center">
      {#if !review}
        {#if error}
          <p class="pointer-events-auto text-center text-lg">{error}</p>
        {:else if answer}
          {@render tooFew(answer)}
        {:else}
          <div class="grid animate-fade-in-late justify-items-center gap-3 text-center text-lg opacity-80"><LoadingGlass /><p class="m-0">{T.loading.year}</p></div>
        {/if}
      {:else}
        {@const r = review}
        {#key `${r.year}:${slide}`}
          <section class="flex flex-col gap-4" aria-roledescription="slide">
            {#if slide === "intro"}
              <p class="animate-story-in text-lg font-bold tracking-wide uppercase opacity-80 wrap-anywhere">{g ? groupName : T.year.intro_kicker}</p>
              <h1 class="animate-story-zoom text-[6.5rem] leading-[0.9] font-bold tracking-tighter [animation-delay:150ms]">{r.year}</h1>
              <p class="animate-story-in text-2xl leading-tight font-bold [animation-delay:500ms]">{fill(g ? T.year.group.intro_title : T.year.intro_title, { year: r.year })}</p>
              <p class="animate-story-in text-lg opacity-90 [animation-delay:700ms]">{g ? T.year.group.intro_text : T.year.intro_text}</p>
              {#if r.days < r.perDay.length}
                <p class="animate-story-in text-base opacity-75 [animation-delay:900ms]">{T.year.intro_partial}</p>
              {/if}
              <p class="mt-8 animate-story-in text-sm opacity-70 [animation-delay:1400ms]">{T.year.hint}</p>
            {:else if slide === "empty"}
              <p class="animate-story-zoom text-[5rem] leading-none" aria-hidden="true">🫖</p>
              <h1 class="animate-story-in text-3xl font-bold [animation-delay:200ms]">{T.year.empty_title}</h1>
              <p class="animate-story-in text-lg opacity-90 [animation-delay:350ms]">{fill(T.year.empty_text, { year: r.year })}</p>
              {#if r.years.length > 0}
                {@render years(r)}
              {/if}
            {:else if slide === "drinks"}
              <p class="animate-story-in text-lg font-bold opacity-85">{g ? T.year.group.drinks_kicker : T.year.drinks_kicker}</p>
              <p class="animate-story-zoom text-[6rem] leading-none font-bold tracking-tighter [animation-delay:150ms]"><CountUp value={r.drinks} format={whole} /></p>
              <p class="animate-story-in text-3xl font-bold [animation-delay:300ms]">{T.year.drinks_unit(r.drinks)}</p>
              <p class="animate-story-in text-xl [animation-delay:1100ms]">{fill(T.year.drinks_std, { std: tenth(r.standardDrinks) })}</p>
              <p class="animate-story-in text-lg opacity-85 [animation-delay:1500ms]">{fill(T.year.drinks_litres, { litres: tenth(r.alcoholLitres) })}</p>
              {#if g}
                <p class="flex flex-wrap items-center gap-2 text-[2.1rem] leading-none" aria-hidden="true">
                  {#each { length: Math.min(GLASSES_SHOWN, g.people) }, i (i)}
                    <span class="animate-day-in [animation-delay:calc(1500ms_+_var(--i)*30ms)]" style:--i={i}>🍺</span>
                  {/each}
                  {#if g.people > GLASSES_SHOWN}
                    <span class="ml-1 animate-day-in text-lg font-bold [animation-delay:calc(1500ms_+_var(--i)*30ms)]" style:--i={GLASSES_SHOWN}>+{whole(g.people - GLASSES_SHOWN)}</span>
                  {/if}
                </p>
                <p class="animate-story-in text-lg opacity-90 [animation-delay:1700ms]">{fill(T.year.group.drinks_people, { n: whole(g.people) })}</p>
              {/if}
            {:else if slide === "nights" && g?.sharedNight}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.year.group.night_kicker}</p>
              <h1 class="animate-story-zoom text-[3.4rem] leading-[1.02] font-bold tracking-tighter [animation-delay:150ms]">{longDay(g.sharedNight.date)}</h1>
              <p class="animate-story-in text-2xl leading-tight font-bold [animation-delay:350ms]">{T.year.group.night_people(g.sharedNight.people, g.people)}</p>
              {@const sharedDay = Math.round((dayDate(g.sharedNight.date).getTime() - dayDate(`${g.year}-01-01`).getTime()) / 86_400_000)}
              {@const blanks = calendar.length - g.perNight.length}
              <div class="mt-2 grid grid-flow-col grid-rows-7 gap-[2px]" role="img" aria-label={T.year.group.calendar_label}>
                {#each calendar as n, i (i)}
                  <span
                    class={["aspect-square animate-day-in rounded-[2px] [animation-delay:calc(400ms_+_var(--i)*2.5ms)]", i - blanks === sharedDay ? "bg-[#fbbf24] outline-2 outline-offset-1 outline-[#fbbf24]" : nightLevel(n, g.sharedNight.people)]}
                    style:--i={i}
                  ></span>
                {/each}
              </div>
              <p class="animate-story-in text-base opacity-80 [animation-delay:1400ms]">{T.year.group.calendar_note}</p>
            {:else if slide === "nights"}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.year.nights_kicker}</p>
              <p class="flex items-baseline gap-3">
                <span class="animate-story-zoom text-[5.5rem] leading-none font-bold tracking-tighter [animation-delay:150ms]"><CountUp value={r.nights} format={whole} /></span>
                <span class="animate-story-in text-3xl font-bold [animation-delay:300ms]">{T.year.nights_unit(r.nights)}</span>
              </p>
              <div class="mt-2 grid grid-flow-col grid-rows-7 gap-[2px]" role="img" aria-label={T.year.calendar_label}>
                {#each calendar as n, i (i)}
                  <span class={["aspect-square animate-day-in rounded-[2px] [animation-delay:calc(400ms_+_var(--i)*2.5ms)]", dayLevel(n)]} style:--i={i}></span>
                {/each}
              </div>
              <p class="animate-story-in text-lg opacity-90 [animation-delay:1400ms]">{fill(T.year.nights_days, { drinking: whole(r.drinkingDays), days: whole(r.days) })}</p>
            {:else if slide === "sober"}
              {@const sober = r.days - r.drinkingDays}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.year.sober_kicker}</p>
              <p class="animate-story-zoom text-[6rem] leading-none font-bold tracking-tighter [animation-delay:150ms]"><CountUp value={sober} format={whole} /></p>
              <p class="animate-story-in text-3xl leading-tight font-bold [animation-delay:300ms]">{T.year.sober_unit(sober)}</p>
              <p class="animate-story-in text-xl [animation-delay:1100ms]">{fill(T.year.sober_share, { pct: Math.round((sober / r.days) * 100) })}</p>
              {#if r.longestBreak}
                <p class="animate-story-in text-lg opacity-90 [animation-delay:1500ms]">
                  {r.longestBreak.days === 1
                    ? fill(T.year.sober_break_one, { date: longDay(r.longestBreak.from) })
                    : fill(T.year.sober_break, { days: whole(r.longestBreak.days), from: longDay(r.longestBreak.from), to: longDay(r.longestBreak.to) })}
                </p>
              {/if}
            {:else if slide === "months"}
              {@const top = maxIndex(r.months)}
              {@const most = Math.max(...r.months, 0.001)}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.year.months_kicker}</p>
              <h1 class="animate-story-in text-3xl leading-tight font-bold [animation-delay:150ms]">{fill(T.year.months_title, { month: monthName(top) })}</h1>
              <div class="mt-4 flex h-56 items-end gap-1.5" role="img" aria-label={T.year.months_label}>
                {#each r.months as v, i (i)}
                  <div class="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                    <span
                      class={["w-full origin-bottom animate-grow-up rounded-t-md [animation-delay:calc(350ms_+_var(--i)*70ms)] h-[calc(max(var(--h),0.02)*100%)]", i === top ? "bg-white" : "bg-white/40"]}
                      style:--h={v / most}
                      style:--i={i}
                    ></span>
                    <span class="text-xs font-bold uppercase opacity-80">{monthLetter(i)}</span>
                  </div>
                {/each}
              </div>
              <p class="animate-story-in text-lg opacity-90 [animation-delay:1400ms]">{fill(T.year.months_amount, { std: tenth(r.months[top]!) })}</p>
            {:else if slide === "week"}
              {@const top = maxIndex(r.weekdays)}
              {@const most = Math.max(...r.weekdays, 1)}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.year.week_kicker}</p>
              <h1 class="animate-story-in text-3xl leading-tight font-bold [animation-delay:150ms]">{fill(g ? T.year.group.week_title : T.year.week_title, { day: weekdayName(top) })}</h1>
              <div class="mt-4 flex h-48 items-end gap-2" role="img" aria-label={T.year.week_label}>
                {#each r.weekdays as v, i (i)}
                  <div class="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                    <span class="text-sm font-bold opacity-90">{v}</span>
                    <span
                      class={["w-full origin-bottom animate-grow-up rounded-t-md [animation-delay:calc(350ms_+_var(--i)*90ms)] h-[calc(max(var(--h),0.02)*85%)]", i === top ? "bg-white" : "bg-white/40"]}
                      style:--h={v / most}
                      style:--i={i}
                    ></span>
                    <span class="text-xs font-bold opacity-80">{T.common.field.weekdays[i]}</span>
                  </div>
                {/each}
              </div>
              {#if g}
                <p class="animate-story-in text-base opacity-80 [animation-delay:1300ms]">{T.year.group.week_note}</p>
              {/if}
              {#if r.usualStart !== null}
                <p class="animate-story-in text-lg opacity-90 [animation-delay:1300ms]">{fill(T.year.week_start, { hour: clockOf(r.usualStart) })}</p>
              {/if}
            {:else if slide === "kinds"}
              {@const slices = pie(r.kinds, RING)}
              {@const first = slices[0]!}
              <p class="animate-story-in text-lg font-bold opacity-85">{g ? T.year.group.kinds_kicker : T.year.kinds_kicker}</p>
              <h1 class="animate-story-in text-[3rem] leading-none font-bold tracking-tighter [animation-delay:150ms]">{T.year.kinds[first.kind]}</h1>
              <p class="animate-story-in text-lg opacity-90 [animation-delay:300ms]">{fill(g ? T.year.group.kinds_share : T.year.kinds_share, { pct: Math.round(first.share * 100) })}</p>
              <div class="relative mx-auto my-2 w-[min(70vw,17rem)] animate-story-zoom [animation-delay:250ms]">
                <svg class="block w-full -rotate-90" viewBox="0 0 200 200" role="img" aria-label={g ? T.year.group.kinds_label : T.year.kinds_label}>
                  <circle cx="100" cy="100" r={RING_R} fill="none" stroke="rgb(255 255 255 / 0.08)" stroke-width="30" />
                  {#each slices as s, i (s.kind)}
                    <circle
                      class="animate-ring-draw [animation-delay:calc(450ms_+_var(--i)*220ms)]"
                      style:--ring={RING}
                      style:--i={i}
                      cx="100"
                      cy="100"
                      r={RING_R}
                      fill="none"
                      stroke={KIND_COLORS[s.kind]}
                      stroke-width="30"
                      stroke-dasharray="{s.length} {RING}"
                      stroke-dashoffset={-s.start}
                    />
                  {/each}
                </svg>
                <div class="absolute inset-0 grid place-content-center text-center">
                  <span class="text-[3.2rem] leading-none" aria-hidden="true">{KIND_EMOJI[first.kind]}</span>
                  <span class="mt-1 text-2xl font-bold"><CountUp value={first.share * 100} format={percent} delay={500} /></span>
                </div>
              </div>
              <ul class="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {#each slices as s, i (s.kind)}
                  <li class="flex animate-story-in items-center gap-2 [animation-delay:calc(1100ms_+_var(--i)*90ms)]" style:--i={i}>
                    <span class="size-3 shrink-0 rounded-full" style:background-color={KIND_COLORS[s.kind]}></span>
                    <span class="min-w-0 truncate font-bold">{T.year.kinds[s.kind]}</span>
                    <span class="ml-auto shrink-0 text-sm opacity-85">{percent(s.share * 100)}</span>
                  </li>
                {/each}
              </ul>
            {:else if slide === "top"}
              {@const first = r.top[0]!}
              <p class="animate-story-in text-lg font-bold opacity-85">{g ? T.year.group.top_kicker : T.year.top_kicker}</p>
              <div class="flex items-center gap-4">
                <div class="grid size-24 shrink-0 animate-story-zoom place-items-center overflow-hidden rounded-xl bg-white text-[3.2rem] shadow-lg [animation-delay:150ms]">
                  {#if first.productId && !noPhoto}
                    <img class="size-full object-contain p-2" src="/api/products/{encodeURIComponent(first.productId)}/photo" alt="" onerror={() => (noPhoto = true)} />
                  {:else}
                    <span aria-hidden="true">{emojiOf(first.name)}</span>
                  {/if}
                </div>
                <div class="min-w-0 animate-story-in [animation-delay:350ms]">
                  <p class="text-2xl leading-tight font-bold break-words">{withoutEmoji(first.name) || first.name}</p>
                  <p class="text-lg opacity-90">{g ? T.year.group.top_first(first.count, g.people) : T.year.top_times(first.count)}</p>
                </div>
              </div>
              {#if r.top.length > 1}
                <ol class="mt-3 flex flex-col gap-2.5">
                  {#each r.top.slice(1) as t, i (t.name)}
                    <li class="animate-story-in [animation-delay:calc(900ms_+_var(--i)*180ms)]" style:--i={i}>
                      <div class="flex items-baseline justify-between gap-3">
                        <span class="truncate font-bold"><span class="opacity-70">{i + 2}.</span> {t.name}</span>
                        <span class="shrink-0 text-sm opacity-85">{g ? T.year.group.top_people(t.count) : T.year.top_times(t.count)}</span>
                      </div>
                      <span class="mt-1 block h-1.5 origin-left animate-grow-x rounded-full bg-white/70 w-[calc(var(--w)*100%)] [animation-delay:calc(1000ms_+_var(--i)*180ms)]" style:--w={t.count / first.count}></span>
                    </li>
                  {/each}
                </ol>
              {/if}
              {#if r.distinct > 1}
                <p class="animate-story-in text-lg opacity-90 [animation-delay:1900ms]">{fill(T.year.top_distinct, { n: whole(r.distinct) })}</p>
              {/if}
            {:else if slide === "big" && r.biggestNight}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.year.big_kicker}</p>
              <h1 class="animate-story-zoom text-[3.4rem] leading-[1.02] font-bold tracking-tighter [animation-delay:150ms]">{longDay(r.biggestNight.date)}</h1>
              <p class="animate-story-in text-lg opacity-85 [animation-delay:350ms]">{capitalize(weekdayName((dayDate(r.biggestNight.date).getUTCDay() + 6) % 7))}</p>
              <p class="animate-story-in text-2xl font-bold [animation-delay:700ms]">
                {fill(T.year.big_text, { drinks: whole(r.biggestNight.drinks), std: tenth(r.biggestNight.standardDrinks) })}
              </p>
            {:else if slide === "late" && r.latest}
              <p class="animate-story-in text-lg font-bold opacity-85">{g ? T.year.group.late_kicker : T.year.late_kicker}</p>
              <p class="animate-story-zoom text-[6rem] leading-none font-bold tracking-tighter tabular-nums [animation-delay:150ms]">{clockText(r.latest.time)}</p>
              <p class="animate-story-in text-xl [animation-delay:600ms]">{g ? longDay(r.latest.date) : fill(T.year.late_text, { date: longDay(r.latest.date), name: r.latest.name })}</p>
              <p class="animate-story-zoom text-[4rem] leading-none [animation-delay:900ms]" aria-hidden="true">🦉</p>
            {:else if slide === "energy"}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.year.energy_kicker}</p>
              <p class="flex items-baseline gap-3">
                <span class="animate-story-zoom text-[5.5rem] leading-none font-bold tracking-tighter [animation-delay:150ms]"><CountUp value={r.kcal} format={whole} /></span>
                <span class="animate-story-in text-3xl font-bold [animation-delay:300ms]">kcal</span>
              </p>
              <p class="animate-story-in text-xl [animation-delay:1100ms]">{T.year.energy_food(Math.round(r.kcal / PIZZA_KCAL), whole(r.kcal / PIZZA_KCAL))}</p>
              {@const pizzas = Math.max(1, Math.round(r.kcal / PIZZA_KCAL))}
              <p class={["flex flex-wrap items-center gap-1 leading-none", pizzas > 30 ? "text-[1.3rem]" : "text-[1.7rem]"]} aria-hidden="true">
                {#each { length: Math.min(PIZZAS_SHOWN, pizzas) }, i (i)}
                  <span class="animate-day-in [animation-delay:calc(1300ms_+_var(--i)*30ms)]" style:--i={i}>🍕</span>
                {/each}
                <!-- the rest as a number, popping in after the last one drawn -->
                {#if pizzas > PIZZAS_SHOWN}
                  <span class="ml-1 animate-day-in text-lg font-bold [animation-delay:calc(1300ms_+_var(--i)*30ms)]" style:--i={PIZZAS_SHOWN}>+{whole(pizzas - PIZZAS_SHOWN)}</span>
                {/if}
              </p>
              {#if r.kcalUnknown > 0}
                <p class="animate-story-in text-base opacity-80 [animation-delay:1600ms]">{T.year.energy_unknown(r.kcalUnknown)}</p>
              {/if}
            {:else if slide === "compare" && r.previous}
              {@const pct = change(r.standardDrinks, r.previous.standardDrinks)}
              <p class="animate-story-in text-lg font-bold opacity-85">{T.year.compare_kicker}</p>
              {#if pct === null}
                <h1 class="animate-story-zoom text-4xl leading-tight font-bold [animation-delay:150ms]">{fill(T.year.compare_same, { year: r.year - 1 })}</h1>
              {:else}
                <p class="animate-story-zoom text-[6rem] leading-none font-bold tracking-tighter [animation-delay:150ms]">
                  {pct < 0 ? "−" : "+"}<CountUp value={Math.abs(pct)} format={percent} />
                </p>
                <p class="animate-story-in text-2xl leading-tight font-bold [animation-delay:400ms]">{fill(pct < 0 ? T.year.compare_less : T.year.compare_more, { year: r.year - 1 })}</p>
              {/if}
              <p class="animate-story-in text-lg opacity-90 [animation-delay:1100ms]">{g?.previous ? fill(T.year.group.compare_people, { now: whole(g.people), then: whole(g.previous.people), year: r.year - 1 }) : fill(T.year.compare_nights, { now: whole(r.nights), then: whole(r.previous.nights), year: r.year - 1 })}</p>
              {#if r.previous.toDate}
                <p class="animate-story-in text-base opacity-75 [animation-delay:1300ms]">{fill(T.year.compare_to_date, { year: r.year - 1 })}</p>
              {/if}
            {:else if slide === "persona" && type}
              <p class="animate-story-in text-lg font-bold opacity-85">{g ? T.year.group.type_kicker : T.year.persona_kicker}</p>
              <p class="animate-story-zoom text-[6rem] leading-none [animation-delay:200ms]" aria-hidden="true">{type.emoji}</p>
              <h1 class="animate-story-in text-[3rem] leading-none font-bold tracking-tighter wrap-anywhere hyphens-auto [animation-delay:700ms]">{type.title}</h1>
              <p class="animate-story-in text-xl [animation-delay:1000ms]">{fill(type.text, { ...type.values, ...(typeof type.values.time === "string" ? { time: clockText(type.values.time) } : {}) })}</p>
            {:else if slide === "summary" && type}
              <p class="animate-story-in text-lg font-bold opacity-85">{summaryTitle}</p>
              <dl class="grid grid-cols-2 gap-2.5">
                {#each [[T.year.summary.drinks, whole(r.drinks)], [T.year.summary.std, whole(r.standardDrinks)], [T.year.summary.nights, whole(r.nights)], g ? [T.year.group.summary.people, whole(g.people)] : [T.year.summary.sober, whole(r.days - r.drinkingDays)]] as [string, string][] as [label, value], i (label)}
                  <div class="animate-story-in rounded-xl bg-white/12 px-4 py-3 [animation-delay:calc(100ms_+_var(--i)*90ms)]" style:--i={i}>
                    <dd class="text-[2rem] leading-tight font-bold">{value}</dd>
                    <dt class="text-sm opacity-85">{label}</dt>
                  </div>
                {/each}
              </dl>
              <dl class="flex flex-col gap-2 animate-story-in [animation-delay:500ms]">
                {#each summaryLines as l (l.label)}
                  <div><dt class="text-sm opacity-80">{l.label}</dt><dd class="truncate text-lg font-bold">{l.value}</dd></div>
                {/each}
              </dl>
              <div class="pointer-events-auto flex flex-wrap gap-2 animate-story-in [animation-delay:700ms]">
                {#if canShare}
                  <button class="btn border-white bg-white text-[#52000a] hover:bg-white/90" disabled={drawing} onclick={share}>
                    <Icon name="share" />{ready ? T.year.share_ready : drawing ? T.year.drawing : T.year.share}
                  </button>
                {/if}
                <button class="btn border-white/50 bg-transparent text-white hover:bg-white/15" onclick={() => (index = 0)}>
                  <Icon name="repeat" />{T.year.replay}
                </button>
              </div>
              {#if r.years.length > 1}
                {@render years(r)}
              {/if}
              <p class="pointer-events-auto mt-2 animate-story-in text-sm opacity-80 [animation-delay:1000ms]">
                <a class="text-white underline" href={T.year.help_link} target="_blank" rel="noopener noreferrer">{T.year.help}</a>
              </p>
            {/if}
            {#if quip}
              <p class="mt-2 self-start animate-story-in rounded-xl bg-white/15 px-4 py-2 text-lg leading-snug font-bold [animation-delay:2100ms]">{quip}</p>
            {/if}
          </section>
        {/key}
      {/if}
    </div>
  </div>
</div>

{#snippet tooFew(a: GroupYearAnswer)}
  <section class="flex flex-col gap-4">
    <p class="animate-story-zoom text-[5rem] leading-none" aria-hidden="true">🫖</p>
    <h1 class="animate-story-in text-3xl font-bold [animation-delay:200ms]">{T.year.empty_title}</h1>
    <p class="animate-story-in text-lg opacity-90 [animation-delay:350ms]">{fill(T.year.group.few_text, { year: a.year, n: a.minPeople })}</p>
    {#if a.years.length > 0}
      {@render years(a)}
    {/if}
  </section>
{/snippet}

{#snippet years(r: { year: number; years: number[] })}
  <div class="pointer-events-auto animate-story-in [animation-delay:850ms]">
    <p class="mb-1.5 text-sm opacity-80">{T.year.other_years}</p>
    <div class="flex flex-wrap gap-1.5">
      {#each r.years as y (y)}
        <button
          class={["rounded-full border px-3 py-1 text-sm font-bold", y === r.year ? "border-white bg-white text-[#52000a]" : "border-white/50 text-white hover:bg-white/15"]}
          aria-current={y === r.year ? "true" : undefined}
          onclick={() => y !== r.year && openYear(y)}>{y}</button
        >
      {/each}
    </div>
  </div>
{/snippet}

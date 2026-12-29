<script lang="ts">
  // A pikakutsu as an A4 page ("Tulosta", JamPrint.svelte): a poster for the wall, or eight A7 cards
  // to cut out for tables, in one or more languages. With `intro`, also what
  // Bläkkiskili is: on the poster itself, and on the cards' backs, a second page for two-sided
  // printing. Mounted for printing, never seen on screen. Portrait or landscape
  // is the print dialog's choice: the landscape: classes follow the paper. `mono` is the look for
  // grayscale and black-and-white printers (the mono: classes, app.css): only black on white. Firefox
  // tells the page when its dialog is set to that, and gets it by itself.
  // It moves to <body>, where the print rules in app.css hide everything beside it.
  import { onMount } from "svelte";
  import QrCode from "#lib/components/ui/QrCode.svelte";
  import type { Locale } from "#shared/api.ts";
  import { dateClock } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { AREAS } from "#lib/i18n/index.ts";
  import { QR_GOAT } from "#lib/groups/qrgoat.ts";

  interface Props {
    url: string;
    group: string;
    expiresAt: number | null;
    /** When the group's event begins, if invites tell it. */
    startsAt: number | null;
    layout: "poster" | "cards";
    /** At least one; the first is the largest on the poster. */
    locales: Locale[];
    /** Say what Bläkkiskili is, for those who don't know it. */
    intro: boolean;
    /** Only black on white. */
    mono: boolean;
    ondone: () => void;
  }
  let { url, group, expiresAt, startsAt, layout, locales, intro, mono, ondone }: Props = $props();

  /** The texts in each language, with the invite's end and the event's start as dates (paper outlives "tomorrow")
   *  that never breaks across lines. */
  const texts = $derived(
    locales.map((locale) => {
      const t = AREAS.group[locale];
      const said = (text: string, ms: number | null) => {
        if (ms === null) return "";
        const at = dateClock(ms, locale);
        return fill(text, { ...at, day: at.day.replaceAll(" ", "\u00a0") });
      };
      return { locale, scan: t.poster_scan, text: t.poster_text, intro: t.poster_intro, unfit: t.poster_unfit, until: said(t.poster_until, expiresAt), event: said(t.poster_event, startsAt) };
    }),
  );
  const several = $derived(locales.length > 1);
  /** Several languages, each with the introduction: the poster's code and texts give way a little. */
  const crowded = $derived(several && intro);

  let poster = $state<HTMLElement>();
  const host = location.host;

  onMount(() => {
    const el = poster!;
    document.body.append(el);
    // No margins on any page while this prints: Firefox leaves the first pages out of the named page
    // in app.css, and its usual margins then push the poster onto a second sheet.
    const margins = new CSSStyleSheet();
    margins.replaceSync("@page { margin: 0 }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, margins];
    let gone = false;
    // Pictures and fonts first: the print takes the page as it is.
    const pictures = ["/kili-256.jpg", QR_GOAT].map((src) => {
      const img = new Image();
      img.src = src;
      return img.decode().catch(() => {});
    });
    void Promise.all([...pictures, document.fonts.ready]).then(() => {
      if (!gone) window.print();
    });
    // Not on `afterprint`: Safari on iPhones may still be drawing its preview then. The print
    // dialog covers the page, so the next touch or key here means it is closed.
    window.addEventListener("pointerdown", ondone, { once: true, capture: true });
    window.addEventListener("keydown", ondone, { once: true, capture: true });
    return () => {
      gone = true;
      window.removeEventListener("pointerdown", ondone, { capture: true });
      window.removeEventListener("keydown", ondone, { capture: true });
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== margins);
      el.remove();
    };
  });
</script>

<!-- The photo turns to mud without colours: the goat of the QR codes stands in for it -->
{#snippet logo(size: string)}
  <img class={[size, "mono:hidden"]} src="/kili-256.jpg" alt="" /><img class={[size, "hidden bg-black mono:block"]} src={QR_GOAT} alt="" />
{/snippet}

<article bind:this={poster} data-poster data-mono={mono ? "" : undefined} class="brand-red hidden bg-white text-center font-brand text-[#18181b] mono:text-black print:block">
  {#if layout === "poster"}
    <!-- landscape: the name and texts on the left, the code on the right, over the red's edge as in portrait -->
    <div class="landscape:relative landscape:h-[209mm] landscape:w-[297mm] landscape:overflow-hidden">
      <header class={["bg-brand-4 px-[15mm] pt-[14mm] pb-[34mm] text-left text-white mono:border-b-[1mm] mono:border-black mono:bg-white mono:text-black landscape:pr-[177mm] landscape:pb-0", crowded ? (startsAt === null ? "landscape:h-[82mm]" : "landscape:h-[75mm]") : "landscape:h-[92mm]"]}>
        <p class="m-0 flex items-center gap-[4mm] text-[8mm] leading-none font-bold">{@render logo("size-[16mm] rounded-[3mm]")} Bläkkiskili</p>
        <h1 class={["mt-[9mm] mb-0 leading-[1.1] tracking-tight wrap-anywhere", group.length > 18 ? "text-[11mm]" : "text-[17mm] landscape:text-[15mm]"]}>{group}</h1>
      </header>
      <!-- a smaller code leaves the room the other languages need -->
      <div
        class={[
          "mx-auto -mt-[23mm] rounded-[5mm] border border-[#e4e4e7] bg-white mono:border-[0.5mm] mono:border-black p-[3mm] landscape:absolute landscape:top-[30mm] landscape:right-[15mm] landscape:m-0",
          crowded ? "w-[102mm] landscape:w-[138mm]" : several ? "w-[114mm] landscape:w-[150mm]" : "w-[135mm] landscape:w-[150mm]",
        ]}
      >
        <QrCode text={url} label={T.group.jam_qr} goat />
      </div>
      <div class={["landscape:ml-[15mm] landscape:text-left", crowded ? "landscape:w-[122mm]" : "landscape:w-[108mm]"]}>
        {#each texts as t (t.locale)}
          <div lang={t.locale} class={crowded ? "mt-[4mm]" : several ? "mt-[6mm]" : "mt-[9mm]"}>
            <p class={["m-0 leading-tight font-bold", crowded ? "text-[6mm]" : several ? "text-[7mm]" : "text-[8.5mm]"]}>{t.scan}</p>
            {#if t.event}<p class={["m-0 leading-tight font-bold text-brand-4 mono:text-black", crowded ? "text-[4mm]" : several ? "mt-[0.5mm] text-[5mm]" : "mt-[2mm] text-[6.5mm]"]}>{t.event}</p>{/if}
            <!-- one thing on each line: run together, they were a block nobody reads -->
            <div
              class={[
                "mx-auto grid text-balance text-[#52525b] mono:text-black",
                crowded ? "mt-[1mm] max-w-[180mm] text-[3.7mm] leading-snug" : several ? "mt-[1.5mm] max-w-[180mm] gap-[0.5mm] text-[4.2mm] leading-snug" : "mt-[3mm] max-w-[160mm] gap-[2mm] text-[5mm] leading-snug",
              ]}
            >
              {#if intro}
                <p class="m-0">{t.intro}</p>
                <p class="m-0">{t.unfit}</p>
              {/if}
              <p class="m-0">{t.text}</p>
              {#if t.until}<p class="m-0 font-bold text-[#18181b] mono:text-black">{t.until}</p>{/if}
            </div>
          </div>
        {/each}
        <!-- crowded in landscape: under the code, where there is room -->
        <p
          class={[
            "mb-0 text-[4.5mm] text-[#52525b] mono:text-black",
            crowded ? "mt-[4mm] landscape:absolute landscape:top-[172mm] landscape:right-[15mm] landscape:mt-0 landscape:w-[138mm] landscape:text-center" : several ? "mt-[6mm]" : "mt-[7mm]",
          ]}
        >
          {host}
        </p>
      </div>
    </div>
  {:else}
    <!-- A4 is exactly eight A7s, lying in portrait and standing in landscape; the dashed lines are where to cut -->
    <div class="grid h-[296mm] w-[210mm] grid-cols-2 grid-rows-4 landscape:h-[209mm] landscape:w-[297mm] landscape:grid-cols-4 landscape:grid-rows-2">
      {#each { length: 8 }, i (i)}
        <section
          class={[
            "flex items-center gap-[3mm] overflow-hidden border-dashed border-[#a1a1aa] mono:border-black py-[6mm] pr-[6mm] pl-[7mm] text-left landscape:flex-col landscape:justify-center landscape:px-[6mm] landscape:py-[5mm] landscape:text-center",
            i % 2 === 0 && "portrait:border-r-[0.2mm]",
            i < 6 && "portrait:border-b-[0.2mm]",
            i % 4 !== 3 && "landscape:border-r-[0.2mm]",
            i < 4 && "landscape:border-b-[0.2mm]",
          ]}
        >
          <div class="w-[50mm] flex-none landscape:w-[46mm]"><QrCode text={url} label={T.group.jam_qr} goat /></div>
          <div class="min-w-0 flex-1 landscape:w-full landscape:flex-none">
            <p class="m-0 flex items-center gap-[1.5mm] text-[3.6mm] leading-none font-bold text-brand-4 mono:text-black landscape:justify-center">{@render logo("size-[6mm] rounded-[1mm]")} Bläkkiskili</p>
            <p class={["mt-[2.5mm] mb-0 leading-[1.1] font-bold wrap-anywhere", group.length > 18 ? "text-[4.2mm]" : "text-[5.5mm]"]}>{group}</p>
            {#each texts as t (t.locale)}
              <div lang={t.locale} class="mt-[2mm]">
                <p class="m-0 text-[3.2mm] leading-tight font-bold">{t.scan}</p>
                {#if t.event}<p class="mt-[0.4mm] mb-0 text-[2.5mm] leading-tight font-bold text-brand-4 mono:text-black">{t.event}</p>{/if}
                <!-- in three languages there is room for one of the two; the page behind the code tells the other -->
                {#if t.until && !(t.event && texts.length > 2)}<p class="mt-[0.4mm] mb-0 text-[2.5mm] leading-tight text-[#52525b] mono:text-black">{t.until}</p>{/if}
              </div>
            {/each}
          </div>
        </section>
      {/each}
    </div>
    {#if intro}
      <!-- The backs: all alike, so they match the fronts whichever way the sheet is turned, and
           without cutting lines, as the two sides never line up exactly -->
      <div class="grid h-[296mm] w-[210mm] break-before-page grid-cols-2 grid-rows-4 landscape:h-[209mm] landscape:w-[297mm] landscape:grid-cols-4 landscape:grid-rows-2">
        {#each { length: 8 }, i (i)}
          <section data-back class="flex flex-col items-center justify-center overflow-hidden px-[8mm] py-[6mm] text-center">
            <p class="m-0 flex items-center gap-[2mm] text-[5mm] leading-none font-bold text-brand-4 mono:text-black">{@render logo("size-[9mm] rounded-[1.5mm]")} Bläkkiskili</p>
            {#each texts as t (t.locale)}
              <div lang={t.locale} class={["grid leading-snug text-balance", several ? "mt-[2mm] text-[3mm]" : "mt-[4mm] gap-[2mm] text-[4mm]"]}>
                <p class="m-0">{t.intro}</p>
                <p class="m-0 text-[#52525b] mono:text-black">{t.unfit}</p>
              </div>
            {/each}
            <p class={["mb-0 text-[3mm] leading-none text-[#52525b] mono:text-black", several ? "mt-[2.5mm]" : "mt-[4mm]"]}>{host}</p>
          </section>
        {/each}
      </div>
    {/if}
  {/if}
</article>

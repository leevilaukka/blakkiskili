<script lang="ts">
  // A pikakutsu as an A4 page ("Tulosta", JamPrint.svelte): a poster for the wall, or eight A7 cards
  // to cut out for tables, in one or more languages. Mounted for printing, never seen on screen.
  // It moves to <body>, where the print rules in app.css hide everything beside it.
  import { onMount } from "svelte";
  import QrCode from "#lib/components/QrCode.svelte";
  import type { Locale } from "#shared/api.ts";
  import { dateClock } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { AREAS } from "#lib/i18n/index.ts";
  import { QR_GOAT } from "#lib/qrgoat.ts";

  interface Props {
    url: string;
    group: string;
    expiresAt: number | null;
    layout: "poster" | "cards";
    /** At least one; the first is the largest on the poster. */
    locales: Locale[];
    ondone: () => void;
  }
  let { url, group, expiresAt, layout, locales, ondone }: Props = $props();

  /** The texts in each language, with the invite's end as a date (paper outlives "tomorrow"). */
  const texts = $derived(
    locales.map((locale) => {
      const t = AREAS.group[locale];
      return { locale, scan: t.poster_scan, text: t.poster_text, until: expiresAt === null ? "" : fill(t.poster_until, dateClock(expiresAt, locale)) };
    }),
  );
  const several = $derived(locales.length > 1);

  let poster = $state<HTMLElement>();
  const host = location.host;

  onMount(() => {
    const el = poster!;
    document.body.append(el);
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
      el.remove();
    };
  });
</script>

<article bind:this={poster} data-poster class="hidden bg-white text-center font-brand text-[#18181b] print:block">
  {#if layout === "poster"}
    <header class="bg-brand-4 px-[15mm] pt-[14mm] pb-[34mm] text-left text-white">
      <p class="m-0 flex items-center gap-[4mm] text-[8mm] leading-none font-bold"><img class="size-[16mm] rounded-[3mm]" src="/kili-256.jpg" alt="" /> Bläkkiskili</p>
      <h1 class={["mt-[9mm] mb-0 leading-[1.1] tracking-tight wrap-anywhere", group.length > 18 ? "text-[11mm]" : "text-[17mm]"]}>{group}</h1>
    </header>
    <!-- a smaller code leaves the room the other languages need -->
    <div class={["mx-auto -mt-[23mm] rounded-[5mm] border border-[#e4e4e7] bg-white p-[3mm]", several ? "w-[118mm]" : "w-[135mm]"]}><QrCode text={url} label={T.group.jam_qr} goat /></div>
    {#each texts as t (t.locale)}
      <div lang={t.locale} class={several ? "mt-[6mm]" : "mt-[9mm]"}>
        <p class={["m-0 leading-tight font-bold", several ? "text-[7mm]" : "text-[8.5mm]"]}>{t.scan}</p>
        <p class={["mx-auto mb-0 text-[#52525b]", several ? "mt-[1.5mm] max-w-[180mm] text-[4.2mm] leading-snug" : "mt-[3mm] max-w-[150mm] text-[5mm] leading-normal"]}>{t.text} {t.until}</p>
      </div>
    {/each}
    <p class={["mb-0 text-[4.5mm] text-[#52525b]", several ? "mt-[6mm]" : "mt-[9mm]"]}>{host}</p>
  {:else}
    <!-- A4 is exactly eight A7s; the dashed lines are where to cut -->
    <div class="grid h-[296mm] w-[210mm] grid-cols-2 grid-rows-4">
      {#each { length: 8 }, i (i)}
        <section class={["flex items-center gap-[3mm] overflow-hidden border-dashed border-[#a1a1aa] py-[6mm] pr-[6mm] pl-[7mm] text-left", i % 2 === 0 && "border-r-[0.2mm]", i < 6 && "border-b-[0.2mm]"]}>
          <div class="w-[50mm] flex-none"><QrCode text={url} label={T.group.jam_qr} goat /></div>
          <div class="min-w-0 flex-1">
            <p class="m-0 flex items-center gap-[1.5mm] text-[3.6mm] leading-none font-bold text-brand-4"><img class="size-[6mm] rounded-[1mm]" src="/kili-256.jpg" alt="" /> Bläkkiskili</p>
            <p class={["mt-[2.5mm] mb-0 leading-[1.1] font-bold wrap-anywhere", group.length > 18 ? "text-[4.2mm]" : "text-[5.5mm]"]}>{group}</p>
            {#each texts as t (t.locale)}
              <div lang={t.locale} class="mt-[2mm]">
                <p class="m-0 text-[3.2mm] leading-tight font-bold">{t.scan}</p>
                {#if t.until}<p class="mt-[0.4mm] mb-0 text-[2.5mm] leading-tight text-[#52525b]">{t.until}</p>{/if}
              </div>
            {/each}
          </div>
        </section>
      {/each}
    </div>
  {/if}
</article>

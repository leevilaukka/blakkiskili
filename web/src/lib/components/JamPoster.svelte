<script lang="ts">
  // A pikakutsu as an A4 page for the wall ("Tulosta"): mounted for printing, never seen on screen.
  // It moves to <body>, where the print rules in app.css hide everything beside it.
  import { onMount } from "svelte";
  import QrCode from "#lib/components/QrCode.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import { QR_GOAT } from "#lib/qrgoat.ts";

  /** `until`: when the invite ends, as a date (a poster outlives "tomorrow"); "" when it doesn't. */
  let { url, group, until, ondone }: { url: string; group: string; until: string; ondone: () => void } = $props();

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
  <header class="bg-brand-4 px-[15mm] pt-[14mm] pb-[34mm] text-left text-white">
    <p class="m-0 flex items-center gap-[4mm] text-[8mm] leading-none font-bold"><img class="size-[16mm] rounded-[3mm]" src="/kili-256.jpg" alt="" /> Bläkkiskili</p>
    <h1 class={["mt-[9mm] mb-0 leading-[1.1] tracking-tight wrap-anywhere", group.length > 18 ? "text-[11mm]" : "text-[17mm]"]}>{group}</h1>
  </header>
  <div class="mx-auto -mt-[23mm] w-[135mm] rounded-[5mm] border border-[#e4e4e7] bg-white p-[3mm]"><QrCode text={url} label={T.group.jam_qr} goat /></div>
  <p class="mt-[9mm] mb-0 text-[8.5mm] leading-tight font-bold">{T.group.poster_scan}</p>
  <p class="mx-auto mt-[3mm] mb-0 max-w-[150mm] text-[5mm] leading-normal text-[#52525b]">{T.group.poster_text} {until}</p>
  <p class="mt-[9mm] mb-0 text-[4.5mm] text-[#52525b]">{host}</p>
</article>

<script lang="ts" module>
  export type InstallArtKind = "hero" | "ios-share" | "ios-add" | "ios-confirm" | "menu" | "mac";

  const LABELS: Record<InstallArtKind, string> = {
    hero: "Bläkkiskili siirtyy selaimesta puhelimen aloitusnäytölle omaksi sovelluksekseen.",
    "ios-share": "Safarin alapalkki: osoiterivin vieressä oleva ⋯-painike on avattu, ja sen valikosta on korostettu Jaa.",
    "ios-add": "Jakovalikko, jossa on korostettu Lisää Koti-valikkoon.",
    "ios-confirm": "Lisää Koti-valikkoon -näkymä, jossa Bläkkiskilin kuvake ja korostettu Lisää-painike.",
    menu: "Selaimen ⋮-valikko, josta on korostettu Lisää aloitusnäytölle.",
    mac: "Safarin Arkisto-valikko, josta on korostettu Lisää Dockiin.",
  };
</script>

<script lang="ts">
  // The install popup's pictures (#lib/InstallPrompt.svelte): drawn here rather than screenshots,
  // so they follow the theme (the colours are the site's tokens) and stay sharp. The app icon is
  // the real one. The browsers' own screens are sketched, not copied: their labels are the ones
  // Finnish iOS, Firefox and macOS show.
  import type { ClassValue } from "svelte/elements";

  let { kind, class: cls = "" }: { kind: InstallArtKind; class?: ClassValue } = $props();
  const id = $props.id();

  const text = "fill-fg";
  const quiet = "fill-secondary";
  const card = "fill-raised stroke-line";
  // What to tap, highlighted: it breathes, so the eye finds it.
  const mark = "fill-brand-1/12 stroke-brand-1 [stroke-width:1.5] animate-breathe";
</script>

{#snippet appIcon(x: number, y: number, size: number)}
  <clipPath id="{id}-icon-{x}-{y}"><rect {x} {y} width={size} height={size} rx={size * 0.225} /></clipPath>
  <image href="/icon-192.png" {x} {y} width={size} height={size} clip-path="url(#{id}-icon-{x}-{y})" />
{/snippet}

{#snippet shareIcon(x: number, y: number)}
  <!-- iOS's share symbol: a box with an arrow up out of it, centred on x, y -->
  <path class="fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.4]" d="M{x - 3} {y - 2}h-2v8h10v-8h-2M{x} {y + 2}v-9M{x - 2.6} {y - 4.4}l2.6-2.6 2.6 2.6" />
{/snippet}

<svg class={["block h-auto w-full text-fg", cls]} viewBox={kind === "hero" ? "0 0 320 160" : "0 0 280 120"} role="img" aria-label={LABELS[kind]}>
  {#if kind === "hero"}
    <defs>
      <linearGradient id="{id}-wall" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0" stop-color="#bf1616" />
        <stop offset="1" stop-color="#52000a" />
      </linearGradient>
    </defs>
    <!-- the site in a browser -->
    <rect class={card} x="16" y="26" width="134" height="108" rx="8" />
    <circle class="fill-line" cx="27" cy="36" r="2.4" />
    <circle class="fill-line" cx="35" cy="36" r="2.4" />
    <circle class="fill-line" cx="43" cy="36" r="2.4" />
    <rect class="fill-surface-2" x="52" y="31" width="90" height="10" rx="5" />
    <text class={quiet} x="97" y="38.4" font-size="6.4" text-anchor="middle">blakkiskili.party</text>
    <line class="stroke-line" x1="16" y1="47" x2="150" y2="47" />
    <rect class="fill-brand-4" x="26" y="54" width="114" height="32" rx="3" />
    <text class="fill-white/80" x="33" y="64" font-size="5.6">Promilleja arviolta</text>
    <text class="fill-white" x="33" y="80" font-size="14" font-weight="700">0,84 ‰</text>
    <line class="stroke-line" x1="28" y1="124" x2="140" y2="124" />
    <path class="fill-none stroke-brand-1 [stroke-width:2] [stroke-linecap:round]" d="M30 121c14-1 18-24 34-25s18 9 30 10 20 6 44 12" />
    <circle class="fill-brand-1" cx="94" cy="106" r="2.6" />

    <!-- becomes an app (the arrow nudges on towards the phone) -->
    <path class="animate-nudge fill-none stroke-secondary [stroke-width:2.5] [stroke-linecap:round] [stroke-linejoin:round]" d="M161 80h26m-7-7 7 7-7 7" />

    <!-- on the phone's home screen -->
    <rect class="fill-none stroke-fg [stroke-width:3]" x="200" y="8" width="100" height="146" rx="16" />
    <rect x="205" y="13" width="90" height="136" rx="11" fill="url(#{id}-wall)" />
    <rect class="fill-black/45" x="237" y="17" width="26" height="6" rx="3" />
    {#each [216, 241, 266] as x (x)}
      <rect class="fill-white/25" {x} y="31" width="18" height="18" rx="4.5" />
      {#if x !== 241}<rect class="fill-white/25" {x} y="58" width="18" height="18" rx="4.5" />{/if}
      <rect class="fill-white/20" {x} y="98" width="18" height="18" rx="4.5" />
    {/each}
    <!-- ours, a bit bigger, new -->
    <rect class="fill-none stroke-white [stroke-width:1.5]" x="236" y="53" width="28" height="28" rx="7" />
    {@render appIcon(238, 55, 24)}
    <text class="fill-white" x="250" y="90" font-size="5.6" font-weight="700" text-anchor="middle">Bläkkiskili</text>
    <circle class="fill-brand-1 stroke-white [stroke-width:1.2]" cx="264" cy="54" r="6.5" />
    <path class="fill-none stroke-white [stroke-width:1.6] [stroke-linecap:round]" d="M264 50.8v6.4M260.8 54h6.4" />
    <rect class="fill-white/15" x="211" y="124" width="78" height="20" rx="8" />
    {#each [217, 236, 255, 274] as x (x)}
      <rect class="fill-white/25" {x} y="127" width="14" height="14" rx="3.5" />
    {/each}
  {:else if kind === "ios-share"}
    <!-- a page above Safari's bar -->
    <rect class="fill-line-soft" x="16" y="12" width="110" height="7" rx="3.5" />
    <rect class="fill-line-soft" x="16" y="26" width="84" height="7" rx="3.5" />
    <rect class="fill-line-soft" x="16" y="40" width="98" height="7" rx="3.5" />
    <!-- the ⋯ menu, opened -->
    <rect class={card} x="146" y="6" width="122" height="66" rx="9" />
    <text class={text} x="158" y="24" font-size="9">Kopioi</text>
    <rect class={mark} x="150" y="30" width="114" height="20" rx="6" />
    <text class={text} x="158" y="43.5" font-size="9" font-weight="700">Jaa</text>
    <g class="text-brand-1">{@render shareIcon(251, 41)}</g>
    <text class={text} x="158" y="64" font-size="9">Lisää kirjanmerkki</text>
    <!-- the bar: back, address, ⋯ -->
    <circle class={card} cx="30" cy="98" r="13" />
    <path class="fill-none stroke-fg [stroke-width:1.6] [stroke-linecap:round] [stroke-linejoin:round]" d="m32 93-5 5 5 5" />
    <rect class={card} x="50" y="85" width="174" height="26" rx="13" />
    <text class={text} x="137" y="101.5" font-size="9" text-anchor="middle">blakkiskili.party</text>
    <circle class="fill-raised stroke-brand-1 [stroke-width:2]" cx="248" cy="98" r="13" />
    <circle class="fill-fg" cx="243" cy="98" r="1.5" />
    <circle class="fill-fg" cx="248" cy="98" r="1.5" />
    <circle class="fill-fg" cx="253" cy="98" r="1.5" />
  {:else if kind === "ios-add"}
    <rect class={card} x="20" y="6" width="240" height="108" rx="11" />
    {#each [["Kopioi", 24], ["Lisää kirjanmerkki", 51], ["Lisää Koti-valikkoon", 78], ["Tulosta", 105]] as const as [label, y], i (label)}
      {#if i > 0}<line class="stroke-line-soft" x1="32" y1={y - 15.5} x2="248" y2={y - 15.5} />{/if}
      {#if i === 2}<rect class={mark} x="25" y={y - 12} width="230" height="22" rx="6" />{/if}
      <text class={[text, i === 3 && "opacity-40"]} x="34" y={y + 3} font-size="9" font-weight={i === 2 ? 700 : 500}>{label}</text>
    {/each}
    <!-- their symbols on the right, as on iOS -->
    <g class="fill-none stroke-secondary [stroke-width:1.3] [stroke-linejoin:round]">
      <rect x="234" y="18" width="8" height="9" rx="1.5" /><path d="M231 24v-8.5h7" />
      <path d="M231 44h5a3 3 0 0 1 3 3v8a3 3 0 0 0-3-2h-5zM245 44h-3a3 3 0 0 0-3 3" />
    </g>
    <g class="fill-none stroke-brand-1 [stroke-width:1.5] [stroke-linecap:round]">
      <rect x="231" y="72" width="13" height="13" rx="3" /><path d="M237.5 75.2v6.6M234.2 78.5h6.6" />
    </g>
    <path class="fill-none stroke-secondary opacity-40 [stroke-width:1.3] [stroke-linejoin:round]" d="M232 104v-5h12v5M234 99v-3h8v3M232 104h-1v5h14v-5h-1M234 106h8v4h-8z" />
  {:else if kind === "ios-confirm"}
    <rect class={card} x="20" y="6" width="240" height="108" rx="11" />
    <text class={quiet} x="34" y="26" font-size="9">Kumoa</text>
    <text class={text} x="140" y="26" font-size="9" font-weight="700" text-anchor="middle">Lisää Koti-valikkoon</text>
    <rect class={mark} x="211" y="13" width="40" height="19" rx="6" />
    <text class="fill-brand-1" x="231" y="26" font-size="9" font-weight="700" text-anchor="middle">Lisää</text>
    <line class="stroke-line-soft" x1="20" y1="40" x2="260" y2="40" />
    {@render appIcon(36, 54, 42)}
    <text class={text} x="92" y="70" font-size="10.5" font-weight="700">Bläkkiskili</text>
    <line class="stroke-line" x1="92" y1="76" x2="244" y2="76" />
    <text class="fill-muted" x="92" y="89" font-size="7.5">https://blakkiskili.party/</text>
    <text class="fill-muted" x="36" y="108" font-size="7">Kuvake lisätään Koti-valikkoon.</text>
  {:else if kind === "menu"}
    <rect class={card} x="12" y="8" width="214" height="26" rx="13" />
    <text class={text} x="30" y="24.5" font-size="9">blakkiskili.party</text>
    <circle class="fill-raised stroke-brand-1 [stroke-width:2]" cx="250" cy="21" r="13" />
    <circle class="fill-fg" cx="250" cy="15.5" r="1.5" />
    <circle class="fill-fg" cx="250" cy="21" r="1.5" />
    <circle class="fill-fg" cx="250" cy="26.5" r="1.5" />
    <rect class={card} x="104" y="42" width="164" height="72" rx="8" />
    <text class={text} x="118" y="60" font-size="9">Uusi välilehti</text>
    <text class={text} x="118" y="82" font-size="9">Jaa</text>
    <rect class={mark} x="108" y="89" width="156" height="21" rx="6" />
    <g class="fill-none stroke-brand-1 [stroke-width:1.4] [stroke-linecap:round] [stroke-linejoin:round]">
      <rect x="117" y="94" width="8" height="12" rx="1.6" /><path d="M121 103.5h.01" />
    </g>
    <text class={text} x="132" y="103" font-size="9" font-weight="700">Lisää aloitusnäytölle</text>
  {:else if kind === "mac"}
    <rect class="fill-raised stroke-line" x="8" y="8" width="264" height="18" rx="4" />
    <text class={text} x="18" y="20.5" font-size="8.5" font-weight="700">Safari</text>
    <rect class="fill-brand-1/12" x="52" y="10" width="40" height="14" rx="3" />
    <text class={text} x="72" y="20.5" font-size="8.5" text-anchor="middle">Arkisto</text>
    <text class={text} x="100" y="20.5" font-size="8.5">Muokkaa</text>
    <text class={text} x="144" y="20.5" font-size="8.5">Näytä</text>
    <text class={text} x="178" y="20.5" font-size="8.5">Historia</text>
    <rect class={card} x="52" y="28" width="150" height="86" rx="6" />
    <text class={text} x="64" y="44" font-size="8.5">Uusi ikkuna</text>
    <text class={text} x="64" y="62" font-size="8.5">Uusi välilehti</text>
    <line class="stroke-line-soft" x1="58" y1="71" x2="196" y2="71" />
    <rect class={mark} x="56" y="75" width="142" height="18" rx="4" />
    <text class={text} x="64" y="87.5" font-size="8.5" font-weight="700">Lisää Dockiin…</text>
    <text class={text} x="64" y="106" font-size="8.5">Sulje ikkuna</text>
  {/if}
</svg>

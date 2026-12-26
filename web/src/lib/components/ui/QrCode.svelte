<script lang="ts">
  // A QR code as SVG (uqr encodes, #lib/groups/qr.ts draws; drawing it here keeps the CSP's no-inline-styles
  // rule). Always dark on white, also in dark mode: that's what phone cameras read reliably.
  import { encode } from "uqr";
  import { drawQr, QR_DARK, QR_EYE } from "#lib/groups/qr.ts";
  import { QR_GOAT } from "#lib/groups/qrgoat.ts";

  interface Props {
    text: string;
    label: string;
    /** The goat in the middle: takes a denser code, so not where it is small or read from afar. */
    goat?: boolean;
    /** Plain black squares, for overlays that keep their own look. */
    plain?: boolean;
  }
  let { text, label, goat = false, plain = false }: Props = $props();

  const QUIET = 2;
  const data = $derived(encode(text, { ecc: goat ? "Q" : "M", border: 0 }).data);
  const qr = $derived(drawQr(data, goat));
  const box = $derived(qr.goat && { x: qr.goat.at + 0.45, y: qr.goat.at + 0.45, width: qr.goat.size - 0.9, height: qr.goat.size - 0.9 });
  const squares = $derived(plain ? data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("") : "");
  const side = $derived(qr.size + 2 * QUIET);
</script>

<svg class="block h-auto w-full rounded-sm" viewBox="{-QUIET} {-QUIET} {side} {side}" role="img" aria-label={label} shape-rendering={plain ? "crispEdges" : undefined}>
  <rect x={-QUIET} y={-QUIET} width={side} height={side} fill="#fff" />
  {#if plain}
    <path d={squares} fill="#000" />
  {:else}
    <path class="mono:fill-black" d={qr.path} fill={QR_DARK} />
    {#each qr.eyes as [x, y] (`${x} ${y}`)}
      <rect class="mono:stroke-black" x={x + 0.5} y={y + 0.5} width="6" height="6" rx="1.8" fill="none" stroke={QR_DARK} />
      <rect class="mono:fill-black" x={x + 2} y={y + 2} width="3" height="3" rx="0.9" fill={QR_EYE} />
    {/each}
    {#if box}
      <rect class="mono:fill-black" {...box} rx="1.6" fill={QR_DARK} />
      <image {...box} href={QR_GOAT} />
    {/if}
  {/if}
</svg>

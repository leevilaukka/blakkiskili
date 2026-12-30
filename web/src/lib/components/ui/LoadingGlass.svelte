<script lang="ts" module>
  /** The loading indicator's drinks: a tumbler of beer, a swirled wine, a sparkling flute, shots, a toast. */
  export const DRINKS = ["beer", "wine", "flute", "shots", "toast"] as const;
  export type Drink = (typeof DRINKS)[number];
  let last: Drink | undefined;
  /** One at random, never the same twice in a row. */
  export function anyDrink(): Drink {
    const others = DRINKS.filter((d) => d !== last);
    return (last = others[Math.floor(Math.random() * others.length)]!);
  }
</script>

<script lang="ts">
  import { tilting } from "#lib/ui/tilt.ts";

  // Each moves in a loop of its own (`animate-pour`, `-swirl`, `-bubble`, `-shot`, `-clink`, `-spark`
  // in app.css, all as long as LOOP_MS). Every loop follows the page's clock, so a glass that takes
  // another's place carries on where it was. With reduced motion they stand still as drawn here.
  // The drinks also stay level when the phone is tilted (`level`, #lib/ui/tilt.ts): each turns around the
  // middle of its surface, and is drawn wider than its glass so the turn never shows an edge.
  let { drink = anyDrink(), class: extra = "" }: { drink?: Drink; class?: string } = $props();
  const id = $props.id();
  const LOOP_MS = 2200;
  const level = "transform-[rotate(var(--tilt,0deg))]";
  // `--low` (1 with the Pohjasakka accent, app.css) leaves only a little at the bottom of its glasses, --drop down.
  const lowering = "transform-[translateY(calc(var(--low,0)*var(--drop)))_rotate(var(--tilt,0deg))]";
  const now = Math.round(performance.now());
  /** The delay that puts a loop where the clock is, `late` ms behind it. */
  const at = (late = 0) => `-${(now + LOOP_MS - late) % LOOP_MS}ms`;
</script>

{#snippet shot(x: number, fill: string, late: number, n: number)}
  <g transform="translate({x} 0)">
    <clipPath id="glass-{id}-{n}"><path d="M2 18h11l-1.5 17h-8z" /></clipPath>
    <g clip-path="url(#glass-{id}-{n})">
      <g class="animate-shot" style:animation-delay={at(late)}>
        <rect class={[level, fill, "[transform-origin:7.5px_22px]"]} x="-10" y="22" width="35" height="24" />
      </g>
    </g>
    <path d="M2 18h11l-1.5 17h-8z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
  </g>
{/snippet}

{#snippet toasting(n: number, mirrored = false)}
  <g class="animate-clink [transform-origin:13px_34px]" style:animation-delay={at()}>
    <clipPath id="glass-{id}-{n}"><path d="M6 11h14l-1.5 23h-11z" /></clipPath>
    <g clip-path="url(#glass-{id}-{n})">
      <!-- the mirrored glass leans the other way, to lean the same way on screen -->
      <g class={["[transform-origin:13px_18px]", mirrored ? "transform-[rotate(calc(var(--tilt,0deg)*-1))]" : level]}>
        <rect class="fill-beer" x="-9" y="18" width="44" height="27" />
        <rect class="fill-beer/35 opacity-[var(--foam,1)]" x="-9" y="14.5" width="44" height="3.5" />
      </g>
    </g>
    <path d="M6 11h14l-1.5 23h-11z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
  </g>
{/snippet}

<svg class={["h-10", drink === "shots" || drink === "toast" ? "w-12" : "w-8", extra]} viewBox={drink === "shots" || drink === "toast" ? "0 0 48 40" : "0 0 32 40"} fill="none" stroke-linecap="round" aria-hidden="true" use:tilting data-drink-art={drink}>
  {#if drink === "beer"}
    <clipPath id="glass-{id}"><path d="M5 4h22l-2.6 32H7.6z" /></clipPath>
    <g clip-path="url(#glass-{id})">
      <g class="transform-[translateY(16px)] animate-pour" style:animation-delay={at()}>
        <g class={[lowering, "[--drop:19px] [transform-origin:16px_10px]"]}>
          <rect class="fill-beer" x="-14" y="10" width="60" height="44" />
          <rect class="fill-beer/35 opacity-[var(--foam,1)]" x="-14" y="6.5" width="60" height="4" />
        </g>
      </g>
    </g>
    <path d="M4 3h24l-2.8 34H6.8z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
  {:else if drink === "wine"}
    <clipPath id="glass-{id}"><path d="M8 3h16c2 9 .5 17-8 17S6 12 8 3z" /></clipPath>
    <g clip-path="url(#glass-{id})">
      <g class={[lowering, "[--drop:5px] [transform-origin:16px_11px]"]}>
        <rect class="animate-swirl fill-wine [transform-origin:16px_11px]" style:animation-delay={at()} x="-8" y="11" width="48" height="24" />
      </g>
    </g>
    <path d="M8 3h16c2 9 .5 17-8 17S6 12 8 3zM16 20v16M10 37h12" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
  {:else if drink === "flute"}
    <clipPath id="glass-{id}"><path d="M10 3h12l-1.2 17c-.3 3.5-2 5-4.8 5s-4.5-1.5-4.8-5z" /></clipPath>
    <g clip-path="url(#glass-{id})">
      <rect class={[level, "fill-beer/35 [transform-origin:16px_9px]"]} x="-4" y="9" width="40" height="26" />
    </g>
    {#each [[14, 20, 0], [18, 17, 700], [15.5, 14, 1300], [17.5, 21, 1700]] as [x, y, late] (late)}
      <circle class="animate-bubble fill-beer" style:animation-delay={at(late)} cx={x} cy={y} r="1.3" />
    {/each}
    <path d="M10 3h12l-1.2 17c-.3 3.5-2 5-4.8 5s-4.5-1.5-4.8-5zM16 25v11M10 37h12" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
  {:else if drink === "shots"}
    {@render shot(0, "fill-beer", 0, 1)}
    {@render shot(16.5, "fill-wine", 200, 2)}
    {@render shot(33, "fill-liqueur", 400, 3)}
  {:else}
    {@render toasting(1)}
    <g transform="matrix(-1 0 0 1 48 0)">{@render toasting(2, true)}</g>
    <path class="animate-spark stroke-star opacity-0" style:animation-delay={at()} d="M24 6V2M19 7l-2.5-3M29 7l2.5-3" stroke-width="2" />
  {/if}
</svg>

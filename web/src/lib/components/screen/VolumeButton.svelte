<script lang="ts">
  // The Spotify test: the volume slider in a popup over its button, so the row stays short. A mouse
  // opens it by coming over the button; a tap, a click or the keyboard opens it until pressed again.
  import Icon from "#lib/components/ui/Icon.svelte";
  import { T } from "#lib/i18n.svelte.ts";

  /** `volume` is 0 to 1; null: the device's can't be set. `shown`: the buttons show; the popup doesn't come back with them. */
  let { volume, shown, onchange }: { volume: number | null; shown: boolean; onchange: (volume: number) => void } = $props();
  const percent = $derived(Math.round((volume ?? 1) * 100));

  let root = $state<HTMLElement>();
  let hovered = $state(false);
  let pinned = $state(false);
  const open = $derived(shown && volume !== null && (hovered || pinned));
  $effect(() => {
    if (!shown) pinned = false;
  });

  const inside = (target: EventTarget | null) => target instanceof Node && !!root?.contains(target);
  /** A drag that ended outside: the slider kept the mouse until now. */
  function released(e: PointerEvent) {
    if (hovered && !inside(document.elementFromPoint(e.clientX, e.clientY))) hovered = false;
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || !open) return;
    if (inside(document.activeElement)) root?.querySelector("button")?.focus(); // not left on a slider that is gone
    hovered = pinned = false;
  }
</script>

<svelte:window onpointerdown={(e) => !inside(e.target) && (pinned = false)} onpointerup={released} {onkeydown} />

<span
  class="relative flex"
  role="group"
  bind:this={root}
  onpointerenter={(e) => e.pointerType === "mouse" && (hovered = true)}
  onpointerleave={(e) => !e.buttons && (hovered = false)}
  onfocusout={(e) => e.relatedTarget && !inside(e.relatedTarget) && (pinned = false)}
>
  <button class="btn btn-icon" disabled={volume === null} aria-label={T.screen.music.volume} aria-expanded={open} aria-controls="music-volume" onclick={() => (pinned = !pinned)}>
    <Icon name={percent ? "volume" : "volume-off"} />
  </button>
  <!-- the padding below joins it to the button, so the mouse doesn't leave on its way up -->
  <span class={["absolute bottom-full left-1/2 z-20 -translate-x-1/2 pb-2", !open && "hidden"]} id="music-volume">
    <span class="card flex items-center gap-2.5 px-3 py-2">
      <input
        class="m-0 h-6 w-[calc(9rem*var(--k,1))] accent-brand-2"
        type="range"
        min="0"
        max="100"
        step="5"
        value={percent}
        oninput={(e) => onchange(e.currentTarget.valueAsNumber / 100)}
        aria-label={T.screen.music.volume}
        aria-valuetext="{percent} %"
      />
      <span class="w-[3.2em] text-right text-[0.85em] whitespace-nowrap text-secondary tabular-nums" aria-hidden="true">{percent} %</span>
    </span>
  </span>
</span>

<!-- A number that counts up from zero when it appears (the year review's cards). At once with less motion. -->
<script lang="ts">
  import { cubicOut } from "svelte/easing";
  import { Tween } from "svelte/motion";
  import { reducedMotion } from "#lib/ui/motion.ts";

  let { value, format, delay = 150, duration = 1400 }: { value: number; format: (n: number) => string; delay?: number; duration?: number } = $props();

  const shown = new Tween(0, { easing: cubicOut });
  $effect(() => {
    void shown.set(value, reducedMotion() ? { duration: 0 } : { duration, delay });
  });
</script>

{format(shown.current)}

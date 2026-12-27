<!-- A number that counts to its new value (the live screens' scoreboard), in step with the chart. -->
<script lang="ts">
  import { untrack } from "svelte";
  import { cubicInOut } from "svelte/easing";
  import { Tween } from "svelte/motion";
  import { GLIDE_MS, reducedMotion } from "#lib/ui/motion.ts";

  let { value, format, still = false }: { value: number; format: (n: number) => string; /** At once: one of very many (GLIDE_MAX). */ still?: boolean } = $props();

  const shown = new Tween(untrack(() => value), { duration: GLIDE_MS, easing: cubicInOut });
  $effect(() => {
    void shown.set(value, still || reducedMotion() ? { duration: 0 } : undefined);
  });
</script>

{format(shown.current)}

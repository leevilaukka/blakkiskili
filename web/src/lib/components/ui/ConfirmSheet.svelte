<!-- The question #lib/ui/confirm.svelte.ts's ask() puts, in a sheet (in the layout, once). -->
<script lang="ts">
  import { answer, asking, type Question } from "#lib/ui/confirm.svelte.ts";
  import { T } from "#lib/i18n.svelte.ts";
  import Sheet from "./Sheet.svelte";

  // Still shown while the sheet slides away after the answer.
  let last: Question | null = null;
  const shown = $derived(asking.current ? (last = asking.current) : last);
</script>

<Sheet open={asking.current !== null} ondismiss={() => answer(false)} labelledby="confirm-text">
  {#if shown}
    <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
      <p id="confirm-text" class="m-0 text-lg">{shown.text}</p>
      <!-- Peruuta first, so it has the focus; on phones the action is the upper of the two full-width
           buttons, Peruuta under it as in the systems' own action sheets -->
      <div class="mt-5 flex flex-col-reverse gap-2 min-[40rem]:flex-row min-[40rem]:justify-end">
        <button class="btn" onclick={() => answer(false)}>{T.parts.cancel}</button>
        <button class={["btn", shown.danger ? "btn-danger" : "btn-primary"]} onclick={() => answer(true)}>{shown.ok}</button>
      </div>
    </div>
  {/if}
</Sheet>

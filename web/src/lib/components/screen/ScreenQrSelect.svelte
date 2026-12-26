<script lang="ts">
  // Whose QR code a screen shows: the group's page, or one of its pikakutsut.
  import { tick } from "svelte";
  import type { JamInfo } from "#shared/api.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";

  let {
    jams,
    value,
    onpick,
    disabled = false,
    label,
    class: cls = "",
  }: {
    jams: JamInfo[];
    /** The pikakutsu's ref; null: the group's page. */
    value: string | null;
    onpick: (ref: string | null) => unknown;
    disabled?: boolean;
    /** Its name, when no <label> around it says one. */
    label?: string;
    class?: string;
  } = $props();

  async function pick(e: Event & { currentTarget: HTMLSelectElement }) {
    const el = e.currentTarget;
    await onpick(el.value || null);
    await tick();
    el.value = value ?? ""; // back to what the screen shows if the change didn't go through
  }
</script>

<select class={cls} value={value ?? ""} onchange={pick} {disabled} aria-label={label}>
  <option value="">{T.group.screen_qr_page}</option>
  {#each jams as j (j.ref)}<option value={j.ref}>{j.name ? fill(T.group.screen_qr_jam, { name: j.name }) : T.group.jam_unnamed}</option>{/each}
</select>

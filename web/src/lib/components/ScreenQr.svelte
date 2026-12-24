<script lang="ts">
  // Changes the QR code of a screen that is on (/screen, the Cast menu), for someone signed in to
  // this browser who may: a TV or anyone else with the link sees nothing here. The screen itself
  // hears of it through its live updates.
  import type { GroupView } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { T } from "#lib/i18n.svelte.ts";
  import { signedInBefore } from "#lib/session.svelte.ts";
  import ScreenQrSelect from "./ScreenQrSelect.svelte";

  let {
    group,
    screen,
    invite,
    onerror,
    note = false,
    class: cls = "",
    selectClass = "",
  }: {
    group: string;
    /** The link's ref (ScreenView.ref). */
    screen: string;
    /** The code the screen shows now, where the page knows it: asks again when it changes. */
    invite?: string | null;
    onerror: (message: string) => void;
    /** Says under it what showing an invite means. */
    note?: boolean;
    class?: string;
    selectClass?: string;
  } = $props();

  let view = $state<GroupView | null>(null);
  let busy = $state(false);
  const link = $derived(view?.screens.find((s) => s.ref === screen));
  const manages = $derived(view?.group.role === "owner" || view?.group.role === "admin");
  const offered = $derived(!!view?.canInvite && !!view.jams.length && !!link && (link.mine || manages));

  async function load() {
    if (!signedInBefore()) return;
    try {
      view = await api.group(group);
    } catch (e) {
      if (e instanceof ApiError && e.code !== "network") view = null; // signed out, or not in the group: nothing to offer
    }
  }
  $effect(() => {
    void invite;
    void load();
  });

  async function pick(ref: string | null) {
    busy = true;
    onerror("");
    try {
      view = await api.setScreenInvite(group, screen, ref);
    } catch (e) {
      onerror(errorText(e));
      await load(); // the invite may have ended meanwhile
    } finally {
      busy = false;
    }
  }
</script>

<!-- an invite made in another tab is there when coming back -->
<svelte:window onfocus={load} />

{#if offered && view && link}
  <label class={cls}>
    {T.group.screen_qr}
    <ScreenQrSelect class={selectClass} jams={view.jams} value={link.invite} onpick={pick} disabled={busy} />
    {#if note && link.invite}<span class="text-sm text-secondary">{T.group.screen_qr_note}</span>{/if}
  </label>
{/if}

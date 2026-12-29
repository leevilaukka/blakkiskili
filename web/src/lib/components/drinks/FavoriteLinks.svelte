<!--
  Links that log a favourite (/log?suosikki=<id>), for an NFC tag or a printed QR code: pick the
  favourite, then its code and address, or write it to a tag here (Chrome on Android). Opening one asks first (routes/log), and it works only for
  the account whose favourite it is.
-->
<script lang="ts">
  import type { FavoriteItem } from "#shared/api.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { canWriteTags, tagProblem, writeTag } from "#lib/app/nfc.ts";
  import { haptic } from "#lib/app/miniapp.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import QrCode from "#lib/components/ui/QrCode.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";

  let { open, favorites, ondismiss }: { open: boolean; favorites: readonly FavoriteItem[]; ondismiss: () => void } = $props();

  let chosen = $state<number | null>(null);
  let copied = $state(false);
  let error = $state(""); // in the sheet: toasts are under it
  const favorite = $derived(favorites.find((f) => f.id === chosen) ?? favorites[0]);
  const url = $derived(favorite ? `${location.origin}/log?suosikki=${favorite.id}` : "");

  const tags = canWriteTags();
  let tag = $state<"idle" | "waiting" | "written">("idle");
  let writing: AbortController | null = null;

  // Another favourite, or the sheet closed: a tag held to the phone now must not get this link.
  $effect(() => {
    void url;
    void open;
    copied = false;
    error = "";
    tag = "idle";
    return () => writing?.abort();
  });

  async function write() {
    if (tag === "waiting") return writing?.abort();
    const mine = (writing = new AbortController());
    error = "";
    tag = "waiting";
    try {
      await writeTag(url, mine.signal);
      if (writing !== mine) return; // a newer write has the button
      tag = mine.signal.aborted ? "idle" : "written";
      if (tag === "written") haptic("success");
    } catch (e) {
      if (writing !== mine) return;
      tag = "idle";
      if (!mine.signal.aborted) error = { blocked: T.log.tag_blocked, off: T.log.tag_off, failed: T.log.tag_failed }[tagProblem(e)];
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
      error = "";
    } catch {
      error = T.log.links_copy_failed;
    }
  }
</script>

<Sheet {open} {ondismiss} labelledby="favorite-links-title">
  <div class="grid gap-4 px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 id="favorite-links-title" class="m-0">{T.log.links_title}</h2>
    <p class="m-0 text-secondary">{T.log.links_text}</p>
    {#if favorite}
      <label class="grid gap-1.25">{T.log.links_favorite}
        <select value={favorite.id} onchange={(e) => (chosen = Number(e.currentTarget.value))}>
          {#each favorites as f (f.id)}<option value={f.id}>{f.description}</option>{/each}
        </select>
      </label>
      <div class="mx-auto w-full max-w-[13rem]"><QrCode text={url} label={fill(T.log.links_qr, { drink: favorite.description })} /></div>
      <label class="grid gap-1.25"><span class="sr-only">{T.log.links_address}</span>
        <input class="font-mono text-sm" type="text" readonly value={url} onfocus={(e) => e.currentTarget.select()} />
      </label>
    {/if}
    {#if tags}<p class={["m-0", tag === "idle" && "sr-only"]} role="status">{tag === "waiting" ? T.log.tag_hold : tag === "written" ? T.log.tag_written : ""}</p>{/if}
    {#if error}<p class="m-0 text-danger" role="alert">{error}</p>{/if}
    <div class="flex flex-wrap justify-end gap-2">
      <button class="btn" onclick={ondismiss}>{T.parts.close}</button>
      {#if tags}<button class="btn" disabled={!favorite} onclick={write}><Icon name={tag === "waiting" ? "x" : "smartphone"} /> {tag === "waiting" ? T.log.tag_cancel : T.log.tag_write}</button>{/if}
      <button class="btn btn-primary" disabled={!favorite} onclick={copy}><Icon name={copied ? "check" : "copy"} /> <span aria-live="polite">{copied ? T.log.links_copied : T.log.links_copy}</span></button>
    </div>
  </div>
</Sheet>

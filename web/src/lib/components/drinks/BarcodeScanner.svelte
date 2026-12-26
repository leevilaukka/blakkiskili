<script lang="ts">
  // Three ways to give a barcode: the camera (read live) and a photo (CodeReader), or the digits typed.
  import CodeReader from "#lib/components/ui/CodeReader.svelte";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { plausibleBarcode } from "#lib/drinks/barcode.ts";
  import { T } from "#lib/i18n.svelte.ts";

  let { onCode, disabled = false }: { onCode: (ean: string) => void; disabled?: boolean } = $props();

  let error = $state("");
  let typed = $state("");

  function submit(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    const digits = typed.replace(/[\s-]/g, "");
    if (!plausibleBarcode(digits)) {
      error = T.products.scanner.bad_digits;
      return;
    }
    onCode(digits);
    typed = "";
  }
</script>

<CodeReader kind="ean" texts={T.products.scanner} {onCode} {disabled} />

<form class="mt-3 flex gap-2" onsubmit={submit}>
  <label class="sr-only" for="ean">{T.products.scanner.digits}</label>
  <input id="ean" class="min-w-0 flex-1" type="text" inputmode="numeric" autocomplete="off" placeholder={T.products.scanner.digits_placeholder} bind:value={typed} maxlength="20" />
  <button class="btn" type="submit" disabled={disabled || !typed.trim()}><Icon name="search" /> {T.products.scanner.search}</button>
</form>

{#if error}<ErrorToast message={error} />{/if}

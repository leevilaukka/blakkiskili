<!--
  "Jaa kuvana": a chart as a picture to the phone's share sheet (WhatsApp, Telegram, …), or
  downloaded where the browser can't share files. The server draws it as /kuvaaja does
  (src/chartimage.ts, GET /api/chart.png and /api/groups/:group/chart.png), for whoever asks and
  never kept. Safari may refuse to share after the wait for the picture (the tap's permission ran
  out): the button then offers it again, ready, for one more tap.
-->
<script lang="ts">
  import Icon from "./Icon.svelte";
  import { errorText, responseError } from "./api.ts";
  import { haptic } from "./miniapp.ts";
  import { showError } from "./toasts.svelte.ts";

  let { url, title }: { url: string; title: string } = $props();
  let busy = $state(false);
  let ready = $state<File | null>(null);

  async function share() {
    if (busy) return;
    busy = true;
    try {
      const file = ready ?? (await draw());
      ready = null;
      if (file) await send(file);
    } catch (e) {
      showError(errorText(e));
    } finally {
      busy = false;
    }
  }

  async function draw(): Promise<File | null> {
    const res = await fetch(url, { credentials: "same-origin" });
    if (res.status === 404) {
      showError("Kuvaajassa ei ole nyt mitään jaettavaa.");
      return null;
    }
    if (!res.ok) throw await responseError(res);
    return new File([await res.blob()], "kuvaaja.png", { type: "image/png" });
  }

  async function send(file: File) {
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title });
        haptic("success");
      } catch (e) {
        const name = (e as DOMException).name;
        if (name === "NotAllowedError") ready = file;
        else if (name !== "AbortError") throw e; // AbortError: the sheet was closed
      }
      return;
    }
    const href = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = href;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
  }
</script>

<button class="btn btn-ghost btn-sm" disabled={busy} onclick={share}>
  <Icon name="share" />{ready ? "Kuva valmis: jaa" : busy ? "Piirretään…" : "Jaa kuvana"}
</button>

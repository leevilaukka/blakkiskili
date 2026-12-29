<!--
  "Jaa kuvana": a chart as a picture to the phone's share sheet (WhatsApp, Telegram, …), or
  downloaded where the browser can't share files. The server draws it as /kuvaaja does
  (src/chartimage.ts, GET /api/chart.png and /api/groups/:group/chart.png), for whoever asks and
  never kept. Safari may refuse to share after the wait for the picture (the tap's permission ran
  out): the button then offers it again, ready, for one more tap.
  In the Telegram Mini App the bot prepares it as a photo message (POST …/chart/share) for
  Telegram's share dialog; if Telegram refuses (the bot may not message them), Telegram downloads
  the picture instead (#lib/app/download.ts).
  On a computer "Kopioi kuva" also puts the picture on the clipboard, to paste into a chat.
-->
<script lang="ts">
  import Icon from "#lib/components/ui/Icon.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import { api, ApiError, errorText, responseError } from "#lib/api.ts";
  import { saveBlob, saveFile } from "#lib/app/download.ts";
  import { canSendPrepared, haptic, sendPreparedMessage } from "#lib/app/miniapp.ts";
  import { showError } from "#lib/ui/toasts.svelte.ts";

  let { url, title }: { url: string; title: string } = $props();
  let busy = $state(false);
  let copying = $state(false);
  let copied = $state(false);
  /** A mouse, and a browser that takes pictures (phones have the share sheet). */
  const canCopy = typeof ClipboardItem === "function" && !!navigator.clipboard?.write && !canSendPrepared() && matchMedia("(pointer: fine)").matches;
  let ready = $state<File | null>(null);

  async function share() {
    if (busy) return;
    busy = true;
    try {
      if (canSendPrepared()) return await shareInTelegram();
      const file = ready ?? (await draw());
      ready = null;
      if (file) await send(file);
    } catch (e) {
      showError(errorText(e));
    } finally {
      busy = false;
    }
  }

  async function copy() {
    if (copying) return;
    copying = true;
    copied = false;
    let problem: unknown = null;
    let nothing = false;
    // The clipboard is given the picture as a promise: Safari takes it only straight from the tap.
    const picture = draw().then(
      (file) => {
        if (file) return file;
        nothing = true; // told already
        throw new Error("nothing to draw");
      },
      (e) => {
        problem = e;
        throw e;
      },
    );
    picture.catch(() => {}); // the clipboard's own refusal may come first
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]);
      copied = true;
      setTimeout(() => (copied = false), 2500);
    } catch {
      if (!nothing) showError(problem ? errorText(problem) : T.parts.share.copy_failed);
    } finally {
      copying = false;
    }
  }

  async function shareInTelegram() {
    try {
      sendPreparedMessage((await api.prepareChartShare(url.replace(/chart\.png$/, "chart/share"))).id);
      return;
    } catch (e) {
      if (e instanceof ApiError && e.code === "nothing_to_draw") return showError(T.parts.share.nothing);
      if (e instanceof ApiError && e.code === "rate_limited") throw e;
    }
    await saveFile(url, T.parts.share.file);
  }

  async function draw(): Promise<File | null> {
    const res = await fetch(url, { credentials: "same-origin" });
    if (res.status === 404) {
      showError(T.parts.share.nothing);
      return null;
    }
    if (!res.ok) throw await responseError(res);
    return new File([await res.blob()], T.parts.share.file, { type: "image/png" });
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
    saveBlob(file, file.name);
  }
</script>

<button class="btn btn-ghost btn-sm" disabled={busy} onclick={share}>
  <Icon name="share" />{ready ? T.parts.share.ready : busy ? T.parts.share.drawing : T.parts.share.share}
</button>
{#if canCopy}
  <button class="btn btn-ghost btn-sm" disabled={copying} onclick={copy}>
    <Icon name={copied ? "check" : "copy"} /><span aria-live="polite">{copied ? T.parts.share.copied : copying ? T.parts.share.drawing : T.parts.share.copy}</span>
  </button>
{/if}

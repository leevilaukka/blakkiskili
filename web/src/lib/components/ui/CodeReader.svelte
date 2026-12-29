<script module lang="ts">
  /** The camera last used, so the next scan opens it straight away (a session's memory only). */
  let preferred: string | null = null;
</script>

<script lang="ts">
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  // Reads a barcode or a QR code from the camera (live) or a photo. Images are read in the browser
  // (#lib/drinks/barcode.ts); only what the code says is handed on. Used by BarcodeScanner (/log) and the
  // groups page's join sheet.
  import { onDestroy, tick } from "svelte";
  import { type CodeKind, readFrame, readPhoto, warmUpDecoder } from "#lib/drinks/barcode.ts";
  import { hasLight, mainBackCamera, nextCamera } from "#lib/drinks/camera.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { haptic } from "#lib/app/miniapp.ts";

  interface Texts {
    open: string;
    aim: string;
    blocked: string;
    no_camera: string;
    failed: string;
    no_reader: string;
    not_in_photo: string;
    photo_failed: string;
  }
  interface Props {
    kind: CodeKind;
    /** What differs by the code read; the shared words (close, switch…) come from T.products.scanner. */
    texts: Texts;
    /** Takes what was read. A text back means it isn't the right code: it is shown, and the camera keeps looking. */
    onCode: (code: string) => string | void;
    disabled?: boolean;
    /** In a sheet: errors show here, since toasts are under the dialog. */
    inSheet?: boolean;
  }
  let { kind, texts, onCode, disabled = false, inSheet = false }: Props = $props();

  const hasCamera = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  const SCAN_GAP_MS = 120;

  let video = $state<HTMLVideoElement>();
  let fileInput = $state<HTMLInputElement>();
  let active = $state(false);
  let starting = $state(false);
  let reading = $state(false);
  let error = $state("");
  /** Why the code in view was refused, in the aiming text's place. */
  let refusal = $state("");
  let stream: MediaStream | null = null;
  /** Every camera's deviceId, once permission has made them known; more than one shows "Vaihda". */
  let cameras = $state<string[]>([]);
  /** The camera's light: on or off, or null when it has none (or the browser can't tell). */
  let light = $state<boolean | null>(null);
  /** Bumped whenever the camera stops, so a scan loop of an earlier start ends. */
  let generation = 0;

  function cameraError(e: unknown): string {
    const name = e instanceof DOMException ? e.name : "";
    if (name === "NotAllowedError" || name === "SecurityError")
      return texts.blocked;
    if (name === "NotFoundError" || name === "OverconstrainedError") return texts.no_camera;
    if (name === "NotReadableError") return T.products.scanner.busy;
    return texts.failed;
  }

  const SIZE = { width: { ideal: 1280 }, height: { ideal: 720 } };
  function open(deviceId: string | null): Promise<MediaStream> {
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: deviceId ? { deviceId: { exact: deviceId }, ...SIZE } : { facingMode: { ideal: "environment" }, ...SIZE },
    });
  }
  const release = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());
  const deviceOf = (s: MediaStream) => s.getVideoTracks()[0]?.getSettings().deviceId ?? null;

  async function videoInputs(): Promise<MediaDeviceInfo[]> {
    try {
      return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    } catch {
      return [];
    }
  }

  /** Opens `deviceId`, or a back camera: Android's main one rather than whichever the browser picks. */
  async function openCamera(deviceId: string | null, gen: number): Promise<MediaStream | null> {
    let s: MediaStream;
    try {
      s = await open(deviceId);
    } catch (e) {
      if (!deviceId) throw e;
      s = await open(null); // that camera is gone
    }
    const devices = await videoInputs();
    cameras = devices.map((d) => d.deviceId).filter(Boolean);
    if (gen !== generation) {
      release(s); // closed while the permission prompt was open
      return null;
    }
    const main = deviceId ? null : mainBackCamera(devices);
    if (main && main !== deviceOf(s)) {
      release(s);
      try {
        s = await open(main);
      } catch {
        s = await open(null);
      }
      if (gen !== generation) {
        release(s);
        return null;
      }
    }
    return s;
  }

  async function start(deviceId: string | null = preferred) {
    error = "";
    refusal = "";
    starting = true;
    warmUpDecoder(kind);
    const gen = ++generation;
    try {
      const s = await openCamera(deviceId, gen);
      if (!s) return;
      stream = s;
      preferred = deviceOf(s);
      active = true;
      await tick();
      if (!video) throw new Error("no video element");
      video.srcObject = s;
      await video.play();
      if (gen !== generation) return; // closed meanwhile
      // asked once it plays: Chrome on Android doesn't know of the light before
      if (hasLight(s.getVideoTracks()[0])) light = false;
      void scan(gen);
    } catch (e) {
      stop();
      error = cameraError(e);
    } finally {
      starting = false;
    }
  }

  async function toggleLight() {
    const track = stream?.getVideoTracks()[0];
    if (!track || light === null) return;
    const on = !light;
    let now: boolean | null = on;
    try {
      // alone: Chrome refuses the light together with the picture's size
      await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }); // TypeScript's DOM doesn't know torch
    } catch {
      now = null; // it said it had one: the button goes
    }
    if (stream?.getVideoTracks()[0] === track) light = now;
  }

  function switchCamera() {
    const next = nextCamera(cameras, stream ? deviceOf(stream) : preferred);
    if (!next) return;
    stop();
    void start(next);
  }

  function stop() {
    generation++;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null; // its light goes out with it
    light = null;
    active = false;
    if (video) video.srcObject = null;
  }

  async function scan(gen: number) {
    // The same number in two frames before it counts: a blurred frame can pass a barcode's checksum.
    // (A QR code's error correction doesn't let that happen.)
    let previous: string | null = null;
    let refused: string | null = null;
    while (gen === generation) {
      let code: string | null = null;
      try {
        if (video) code = await readFrame(video, kind);
      } catch (e) {
        console.error("Barcode decoder failed:", e);
        if (gen === generation) {
          stop();
          error = texts.no_reader;
        }
        return;
      }
      if (gen !== generation) return;
      if (code && code !== refused && (kind === "qr" || code === previous)) {
        const no = onCode(code);
        if (!no) {
          stop();
          haptic("success");
          return;
        }
        refused = code;
        refusal = no;
        haptic("error");
      }
      if (code) previous = code;
      await new Promise((r) => setTimeout(r, SCAN_GAP_MS));
    }
  }

  async function photo() {
    const file = fileInput?.files?.[0];
    if (!file) return;
    stop();
    error = "";
    reading = true;
    try {
      const code = await readPhoto(file, kind);
      error = code ? (onCode(code) ?? "") : texts.not_in_photo;
    } catch (e) {
      console.error("Barcode photo failed:", e);
      error = texts.photo_failed;
    } finally {
      reading = false;
      if (fileInput) fileInput.value = ""; // the same photo can be picked again
    }
  }

  // A hidden tab keeps no camera open.
  function onVisibility() {
    if (document.hidden && active) stop();
  }

  onDestroy(stop);
</script>

<svelte:document onvisibilitychange={onVisibility} />

{#if active}
  <div class="relative mb-3 aspect-[4/3] max-h-[60vh] overflow-hidden rounded-sm bg-black">
    <!-- svelte-ignore a11y_media_has_caption -->
    <video class="block size-full object-cover" bind:this={video} muted playsinline></video>
    {#if kind === "qr"}
      <div class="absolute top-[calc(50%-1rem)] left-1/2 aspect-square h-[62%] -translate-1/2 rounded-xl border-3 border-white/90 shadow-[0_0_0_1px_rgb(0_0_0/35%)]" aria-hidden="true"></div>
    {:else}
      <div class="absolute inset-x-[12%] top-1/2 h-[2px] bg-brand-1 shadow-[0_0_0_1px_rgb(255_255_255/40%)]" aria-hidden="true"></div>
    {/if}
    <p class="absolute inset-x-0 bottom-0 m-0 bg-black/45 p-1.5 text-center text-sm text-white" aria-live="polite">{refusal || texts.aim}</p>
  </div>
{/if}

<div class="flex flex-wrap gap-2">
  {#if active}
    <button class="btn" onclick={stop}><Icon name="x" /> {T.products.scanner.close}</button>
    {#if light !== null}<button class="btn aria-pressed:border-brand-4 aria-pressed:bg-brand-4 aria-pressed:text-white" aria-pressed={light} onclick={toggleLight}><Icon name="zap" /> {T.products.scanner.light}</button>{/if}
    {#if cameras.length > 1}<button class="btn" onclick={switchCamera}><Icon name="repeat" /> {T.products.scanner.switch}</button>{/if}
  {:else if hasCamera}
    <button class={["btn", kind === "ean" && "btn-primary"]} disabled={disabled || starting} onclick={() => start()}><Icon name="camera" /> {starting ? T.products.scanner.opening : texts.open}</button>
  {/if}
  <button class="btn" disabled={disabled || reading} onclick={() => fileInput?.click()}>
    <Icon name="image" /> {reading ? T.products.scanner.reading : T.products.scanner.photo}
  </button>
  <input class="sr-only" type="file" accept="image/*" tabindex="-1" aria-hidden="true" bind:this={fileInput} onchange={photo} />
</div>

{#if error && inSheet}<p class="mt-3 mb-0 text-danger" role="alert">{error}</p>{:else if error}<ErrorToast message={error} />{/if}


// Which camera the barcode scanner opens.
//
// `facingMode: "environment"` alone leaves the choice among a phone's back cameras to the browser,
// which on multi-lens Android phones can be the telephoto or the ultra-wide (a OnePlus in
// Telegram's WebView opened the 2× lens). Chromium on Android names cameras
// "camera2 <id>, facing back", and Android numbers the main back camera lowest (normally 0), so
// once labels are readable (after permission) that one is picked. Other platforms keep the
// browser's choice: iOS's "Back Camera" is already the main one.

const ANDROID_BACK = /^camera2 (\d+), facing back$/;

/** The parts of a `MediaDeviceInfo` read here (plain, so the root type check needs no DOM types). */
export interface CameraInfo {
  kind: string;
  label: string;
  deviceId: string;
}

/** The deviceId of Android's main back camera among `devices`, or null if none is recognised. */
export function mainBackCamera(devices: CameraInfo[]): string | null {
  let best: { id: string; n: number } | null = null;
  for (const d of devices) {
    const m = d.kind === "videoinput" ? ANDROID_BACK.exec(d.label) : null;
    if (!m) continue;
    const n = Number(m[1]);
    if (!best || n < best.n) best = { id: d.deviceId, n };
  }
  return best?.id ?? null;
}

/** Whether a camera's track has a light the browser can turn on (phones' back cameras; not in Firefox, which can't tell). */
export function hasLight(track: { getCapabilities?(): object } | undefined): boolean {
  const { torch } = (track?.getCapabilities?.() ?? {}) as { torch?: unknown };
  return torch === true || (Array.isArray(torch) && torch.includes(true)); // Chrome says true, the standard's form is a list
}

/** The camera after `current` among `cameras`, round the list, for the "switch camera" button. */
export function nextCamera(cameras: string[], current: string | null): string | null {
  if (cameras.length < 2) return null;
  const i = current ? cameras.indexOf(current) : -1;
  return cameras[(i + 1) % cameras.length]!;
}

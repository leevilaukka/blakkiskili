/**
 * A photo shared to the installed app (the manifest's share target) waits here, in the Cache
 * Storage of this browser, between the service worker that receives it and the /share page that
 * reads its barcode. Nothing sends it anywhere; the page deletes it once read.
 */
export const SHARE_CACHE = "kili-share";
/** Its key in SHARE_CACHE: a key only, never a page or a request. */
export const SHARED_PHOTO = "/share/photo";

/** The waiting photo, taken out of the cache (so it's read once), or null. */
export async function takeSharedPhoto(): Promise<Blob | null> {
  try {
    const cache = await caches.open(SHARE_CACHE);
    const hit = await cache.match(SHARED_PHOTO);
    await cache.delete(SHARED_PHOTO);
    return hit ? await hit.blob() : null;
  } catch {
    return null;
  }
}

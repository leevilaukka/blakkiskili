import { describe, expect, test } from "bun:test";
import { GroupPhotos } from "../src/server/photos.ts";

const HOUR = 3600_000;
const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, n]);

/** A Telegram whose group photo can be changed, removed, broken or held back. */
function world() {
  const state = { now: 1_000_000, photo: 1 as number | null, down: false, asked: 0, held: Promise.resolve() };
  const photos = new GroupPhotos({
    botToken: "1:x",
    now: () => state.now,
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/getChat?")) {
        state.asked += 1;
        await state.held;
        if (state.down) return new Response(null, { status: 502 });
        return Response.json({ ok: true, result: state.photo === null ? {} : { photo: { small_file_id: "SMALL" } } });
      }
      if (url.includes("/getFile?")) return Response.json({ ok: true, result: { file_path: "photos/1.jpg" } });
      return new Response(jpeg(state.photo!));
    }) as typeof fetch,
  });
  const get = async () => {
    const photo = await photos.get("group", -1);
    return typeof photo === "string" ? photo : photo.bytes[3]!;
  };
  return { state, get, refreshed: () => Bun.sleep(5) };
}

describe("a group photo past its hour", () => {
  test("is shown at once while one new fetch runs, and the next to ask gets the new one", async () => {
    const { state, get, refreshed } = world();
    expect(await get()).toBe(1);
    state.now += HOUR - 1;
    expect(await get()).toBe(1);
    expect(state.asked).toBe(1);

    state.now += 1;
    state.photo = 2;
    const { promise, resolve } = Promise.withResolvers<void>();
    state.held = promise;
    expect(await Promise.all([get(), get()])).toEqual([1, 1]); // Telegram hasn't answered yet
    expect(state.asked).toBe(2);

    resolve();
    await refreshed();
    expect(await get()).toBe(2);
    expect(state.asked).toBe(2);
  });

  test("goes when the group no longer has one", async () => {
    const { state, get, refreshed } = world();
    await get();
    state.now += HOUR;
    state.photo = null;
    expect(await get()).toBe(1);
    await refreshed();
    expect(await get()).toBe("missing");
  });

  test("stays while Telegram can't be asked, but no longer than a day from its fetch", async () => {
    const { state, get, refreshed } = world();
    await get();
    state.down = true;
    state.now += HOUR;
    expect(await get()).toBe(1);
    await refreshed();
    state.now += 23 * HOUR - 1;
    expect(await get()).toBe(1);
    await refreshed();
    state.now += 1;
    expect(await get()).toBe("unavailable");
    state.down = false;
    expect(await get()).toBe(1);
  });
});

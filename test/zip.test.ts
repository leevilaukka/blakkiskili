import { describe, expect, test } from "bun:test";
import { zip } from "../src/lib/zip.ts";

/** The first local file header of our zip: name and body, with the header's fields. */
function firstEntry(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x04034b50);
  const nameLength = view.getUint16(26, true);
  const compressedSize = view.getUint32(18, true);
  return {
    method: view.getUint16(8, true),
    crc: view.getUint32(14, true),
    compressedSize,
    uncompressedSize: view.getUint32(22, true),
    name: new TextDecoder().decode(bytes.subarray(30, 30 + nameLength)),
    body: new Uint8Array(bytes.subarray(30 + nameLength, 30 + nameLength + compressedSize)),
  };
}

describe("zip", () => {
  test("compresses a compressible entry with DEFLATE and keeps it readable", () => {
    const text = "id,alcohol,description\n".repeat(50);
    const entry = firstEntry(zip([{ name: "drinks.csv", data: text }], Date.now()));
    expect(entry.name).toBe("drinks.csv");
    expect(entry.method).toBe(8);
    expect(entry.uncompressedSize).toBe(new TextEncoder().encode(text).length);
    expect(entry.compressedSize).toBeLessThan(entry.uncompressedSize);
    expect(new TextDecoder().decode(Bun.inflateSync(entry.body, { windowBits: -15 }))).toBe(text);
    expect(entry.crc).toBe(Bun.hash.crc32(new TextEncoder().encode(text))); // CRC covers the original data
  });

  test("stores an entry that DEFLATE would make larger", () => {
    const data = new Uint8Array([7]);
    const entry = firstEntry(zip([{ name: "tiny.bin", data }], Date.now()));
    expect(entry.method).toBe(0);
    expect(entry.compressedSize).toBe(1);
    expect(entry.body).toEqual(data);
    expect(Bun.hash.crc32(entry.body)).toBe(entry.crc);
  });
});

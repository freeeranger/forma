/** The zip writer behind multi-layer export: entries read back intact (names, sizes, CRC, content). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, inflateRawSync } from "node:zlib";
import { zip } from "./export";

test("zip: every entry reads back from the central directory", () => {
  const files = [
    { name: "Hero@2x.png", data: Buffer.from("\x89PNG fake image data ".repeat(50), "latin1") },
    { name: "Carte d'été.pdf", data: Buffer.from("%PDF-1.4 tiny") },
  ];
  const z = zip(files);
  const end = z.length - 22;
  assert.equal(z.readUInt32LE(end), 0x06054b50);
  assert.equal(z.readUInt16LE(end + 10), 2);
  let at = z.readUInt32LE(end + 16);
  for (const f of files) {
    assert.equal(z.readUInt32LE(at), 0x02014b50);
    assert.equal(z.readUInt32LE(at + 16), crc32(f.data));
    const size = z.readUInt32LE(at + 20);
    const nameLen = z.readUInt16LE(at + 28);
    assert.equal(z.subarray(at + 46, at + 46 + nameLen).toString("utf8"), f.name);
    const local = z.readUInt32LE(at + 42);
    assert.equal(z.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + z.readUInt16LE(local + 26);
    assert.deepEqual(inflateRawSync(z.subarray(start, start + size)), f.data);
    at += 46 + nameLen;
  }
});

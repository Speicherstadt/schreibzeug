import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { replaceStartingWith } from "../src/replace";
import { entriesStartingWith } from "../src/unzip";

const BM = strToU8("BM");
/** Bytes, die sich nicht packen lassen, mit festem Anfang; der Packer lässt sie in Blöcken zu 64 KB ungepackt. */
const noise = (start: string, length: number) => {
  const state = { seed: 1 };
  const bytes = Uint8Array.from({ length }, () => {
    state.seed = (state.seed * 48271) % 2147483647;
    return state.seed >> 8;
  });
  bytes.set(strToU8(start));
  return bytes;
};

const parts = {
  mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }],
  "word/document.xml": strToU8("<w:document>BM</w:document>".repeat(500)),
  "word/media/image1.bmp": strToU8(`BM${"\0".repeat(5000)}`),
  "word/media/foto.dib": noise("BM", 180_000),
  "word/media/größe.bmp": [strToU8("BMstored"), { level: 0 }],
  "word/media/image3.png": noise("\x89PNG", 90_000),
  "word/media/empty.bmp": new Uint8Array(0),
  "word/media/short.bmp": strToU8("B"),
} as const;
const archive = zipSync(parts as unknown as Parameters<typeof zipSync>[0]);
const BITMAPS = ["word/media/image1.bmp", "word/media/foto.dib", "word/media/größe.bmp"];
const newContent = async (bytes: () => Uint8Array) => strToU8(`PNG ${bytes().length}`);

const count = (haystack: Uint8Array, needle: Uint8Array) =>
  Buffer.from(haystack).toString("latin1").split(Buffer.from(needle).toString("latin1")).length - 1;

describe("replacing parts by what they start with", () => {
  it("finds them whatever they are called and however they are packed", () => {
    expect(entriesStartingWith(archive, BM).found.map(({ path }) => path)).toEqual(BITMAPS);
  });

  it("reads only where a part begins, so a damaged one does not hide them", () => {
    const damaged = zipSync({
      "a.png": noise("\x89PNG", 3000),
      "b.bmp": strToU8("BM"),
      "c.dib": noise("BM", 3000),
    });
    // Der Packer ließ „a.png“ ungepackt; sein Block nennt jetzt mehr Bytes, als da sind (RFC 1951, 3.2.4).
    damaged.set([0xff, 0xff, 0, 0], 30 + "a.png".length + 1);
    expect(entriesStartingWith(damaged, BM).found.map(({ path }) => path)).toEqual(["b.bmp", "c.dib"]);
  });

  it("replaces them and leaves the rest as it is, still packed", async () => {
    const replaced = await replaceStartingWith(archive, BM, newContent);
    const [before, after] = [unzipSync(archive), unzipSync(replaced)];
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    for (const [name, bytes] of Object.entries(after)) {
      const old = before[name] as Uint8Array;
      if (BITMAPS.includes(name)) expect(strFromU8(bytes)).toBe(`PNG ${old.length}`);
      else expect(bytes).toEqual(old);
    }
    // OpenDocument will den Typ zuerst und ungepackt.
    expect(strFromU8(replaced.subarray(30, 38))).toBe("mimetype");
    const { offset } = entriesStartingWith(archive, BM);
    expect(replaced.subarray(0, offset)).toEqual(archive.subarray(0, offset));
    expect(count(replaced.subarray(offset), strToU8("word/document.xml"))).toBe(1);
  });

  it("keeps a part that cannot be replaced", async () => {
    const keepsStored = async (bytes: () => Uint8Array) => (bytes().length === 8 ? null : strToU8("PNG"));
    const after = unzipSync(await replaceStartingWith(archive, BM, keepsStored));
    expect(BITMAPS.map((name) => strFromU8(after[name] as Uint8Array).slice(0, 8))).toEqual([
      "PNG",
      "PNG",
      "BMstored",
    ]);
  });

  it("reads a name in UTF-8 where the packer did not say so", async () => {
    const unmarked = archive.slice();
    const [name] = [strToU8("word/media/größe.bmp")];
    for (let at = 0; at < unmarked.length - 46; at += 1) {
      const isCentral = unmarked[at] === 0x50 && unmarked[at + 1] === 0x4b && unmarked[at + 2] === 1;
      if (isCentral && name.every((byte, index) => unmarked[at + 46 + index] === byte)) unmarked[at + 9] = 0;
    }
    const after = entriesStartingWith(await replaceStartingWith(unmarked, BM, newContent), strToU8("PNG 8"));
    expect(after.found.map(({ path }) => path)).toEqual(["word/media/größe.bmp"]);
  });

  it("loses none where the names are not in UTF-8, as old packers wrote them", async () => {
    const old = zipSync({
      "word/media/bild1.bmp": strToU8("BMeins"),
      "word/media/bild2.bmp": strToU8("BMzwei!"),
    });
    // Codepage 437: „bildä.bmp“ und „bildö.bmp“.
    const [umlauts, name] = [{ 49: 0x84, 50: 0x94 } as Record<number, number>, strToU8("media/bild")];
    for (let at = name.length; at < old.length; at += 1) {
      if (name.every((byte, index) => old[at - name.length + index] === byte))
        old[at] = umlauts[old[at] ?? 0] ?? 0;
    }
    const after = await replaceStartingWith(old, BM, newContent);
    expect(entriesStartingWith(after, strToU8("PNG ")).found.map(({ bytes }) => strFromU8(bytes()))).toEqual([
      "PNG 6",
      "PNG 7",
    ]);
  });

  it("gives back the same bytes where there is none, or none was replaced", async () => {
    const without = zipSync({ "word/document.xml": strToU8("<w:document/>") });
    expect(await replaceStartingWith(without, BM, newContent)).toBe(without);
    expect(await replaceStartingWith(archive, BM, async () => null)).toBe(archive);
  });

  it("refuses more parts than the directory can count, instead of losing one", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 65_534 }, (_, index) => [`${index}`, new Uint8Array(0)]),
    );
    const full = zipSync({ "a.bmp": strToU8("BM"), ...many }, { level: 0 });
    await expect(replaceStartingWith(full, BM, newContent)).rejects.toThrow("Zip64");
  });

  it("does not unpack what declares to be too large for any picture", async () => {
    const huge = zipSync({ "a.bmp": strToU8("BM") });
    const { header } = entriesStartingWith(huge, BM).found[0] ?? { header: new Uint8Array() };
    new DataView(header.buffer, header.byteOffset).setUint32(24, 600 * 1024 * 1024, true);
    expect(() => entriesStartingWith(huge, BM).found[0]?.bytes()).toThrow("more than");
  });
});

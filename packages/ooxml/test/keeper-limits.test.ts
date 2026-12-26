import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { hasPlaceholder, newKeeper } from "../src";
import { placeholderFor } from "../src/placeholder";
import { pack, relationship, relationships } from "./svg-parts";

/* Was große, viele oder präparierte Dateien nicht verlieren und nicht anhalten dürfen (#552, #584). */

const tiff = new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 2, 3]);
const pict = new Uint8Array(600).fill(3, 512);
const emf = new Uint8Array(100);
emf.set([1, 0, 0, 0]);
emf.set([0x20, 0x45, 0x4d, 0x46], 40);
const MB = 1024 * 1024;

const failing = async () => Promise.reject(new Error("x2t stopped"));
const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => undefined);
const holding = (pictures: Record<string, Uint8Array>, more: Record<string, string | Uint8Array> = {}) =>
  pack({
    "xl/_rels/a.xml.rels": relationships(
      ...Object.keys(pictures).map((name, index) => relationship(`rId${index}`, `media/${name}`)),
    ),
    ...Object.fromEntries(Object.entries(pictures).map(([name, bytes]) => [`xl/media/${name}`, bytes])),
    ...more,
  });
const sheets = (all: Uint8Array[]) =>
  zipSync(Object.fromEntries(all.map((sheet, index) => [`word/embeddings/${index}.xlsx`, sheet])), {
    level: 0,
  });
/** Alle Bilder in den eingebetteten Dateien. */
const inside = (file: Uint8Array) =>
  Object.values(unzipSync(file)).flatMap((sheet) =>
    Object.entries(unzipSync(sheet, { filter: ({ name }) => name.includes("/media/") })).map(
      ([, picture]) => picture,
    ),
  );

describe("files inside the document", () => {
  it("get every picture back in whatever order the converter writes them, also copied ones", async () => {
    const keeper = newKeeper(failing);
    const plain = holding({}, { "xl/a.xml": "<a/>" });
    const kept = await keeper.keep(sheets([holding({ "a.pict": pict }), ...Array(39).fill(plain)]));
    const { "word/embeddings/0.xlsx": first = plain, ...others } = unzipSync(kept);
    const saved = sheets([...Object.values(others), first, first, first]);
    expect(inside(keeper.restore(saved, {}))).toEqual([pict, pict, pict]);
  });

  it("get their pictures back when their own text is long", async () => {
    const warn = quiet();
    const keeper = newKeeper(failing);
    const large = holding({ "a.pict": pict }, { "xl/sheet.xml": new Uint8Array(60 * MB) });
    const kept = await keeper.keep(sheets([large, holding({}), holding({})]));
    expect(inside(keeper.restore(kept, {}))).toEqual([pict]);
    warn.mockRestore();
  }, 60_000);

  it("get their pictures back beside large ones with an ordinary black and white PNG", async () => {
    const keeper = newKeeper(failing);
    const logo = placeholderFor(strToU8("x")).slice(0, -30);
    const plain = holding({ "a.png": logo }, { "xl/sheet.xml": new Uint8Array(100 * MB) });
    const { "word/embeddings/0.xlsx": kept = plain } = unzipSync(
      await keeper.keep(sheets([holding({ "a.pict": pict })])),
    );
    const saved = keeper.restore(sheets([...Array(4).fill(plain), kept]), {});
    expect(inside(saved).at(-1)).toEqual(pict);
  }, 60_000);

  it("get their pictures back beside copies that are too large to unpack", async () => {
    const keeper = newKeeper(failing);
    const large = holding({ "a.pict": pict }, { "xl/sheet.xml": new Uint8Array(100 * MB) });
    const { "word/embeddings/0.xlsx": first = large } = unzipSync(await keeper.keep(sheets([large])));
    const { "word/embeddings/0.xlsx": small = large } = unzipSync(
      await keeper.keep(sheets([holding({ "a.pict": pict })])),
    );
    const saved = keeper.restore(sheets([...Array(4).fill(first), small]), {});
    expect(inside(saved).at(-1)).toEqual(pict);
  }, 60_000);

  it("cannot unpack endless relations", async () => {
    const warn = quiet();
    const bomb = pack({ "xl/_rels/a.xml.rels": new Uint8Array(120 * MB), "xl/media/a.pict": pict });
    const start = process.cpuUsage().user;
    await newKeeper(failing).keep(sheets(Array(30).fill(bomb)));
    expect((process.cpuUsage().user - start) / 1000).toBeLessThan(2000);
    warn.mockRestore();
  }, 120_000);
});

it("scans too large to keep do not take the other pictures with them", async () => {
  const warn = quiet();
  const scan = new Uint8Array(70 * MB);
  scan.set(tiff);
  const link = relationship("rId9", "https://a.example/b.png", ' TargetMode="External"');
  const file = holding(
    { "a.tiff": scan, "b.tiff": scan, "c.emf": emf },
    { "xl/_rels/b.xml.rels": relationships(link) },
  );
  const parts = unzipSync(await newKeeper(failing).keep(file));
  expect(hasPlaceholder({ emf: parts["xl/media/c.emf"] ?? emf })).toBe(true);
  expect(strFromU8(parts["xl/_rels/b.xml.rels"] ?? emf)).not.toContain("a.example");
  warn.mockRestore();
}, 60_000);

it("files inside that are too large to look through do not take the other pictures with them", async () => {
  const warn = quiet();
  const sheet = pack({ "xl/a.xml": "<a/>" });
  const large = new Uint8Array(70 * MB);
  large.set(sheet);
  const file = holding({ "c.emf": emf }, { "xl/embeddings/a.xlsx": large, "xl/embeddings/b.xlsx": large });
  const parts = unzipSync(await newKeeper(failing).keep(file));
  expect(hasPlaceholder({ emf: parts["xl/media/c.emf"] ?? emf })).toBe(true);
  warn.mockRestore();
}, 60_000);

it("does not hand the converter a TIFF whose pages go round in a circle", async () => {
  const warn = quiet();
  const circle = new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 8, 0, 0, 0]);
  const draw = vi.fn(failing);
  const kept = unzipSync(await newKeeper(draw).keep(holding({ "a.tiff": circle })));
  expect(draw).not.toHaveBeenCalled();
  expect(hasPlaceholder({ a: kept["xl/media/a.tiff"] ?? circle })).toBe(true);
  warn.mockRestore();
});

it("shows a PCX of every version", async () => {
  const draw = vi.fn(async () => ({ "image1.jpg": new Uint8Array([0xff, 0xd8, 0xff]) }));
  for (const version of [0, 2, 3, 4, 5])
    await newKeeper(draw).keep(holding({ "a.pcx": new Uint8Array([10, version, 1, 8]) }));
  expect(draw).toHaveBeenCalledTimes(5);
});

it("still gives back the same bytes when nothing was kept", () => {
  const file = holding({ "a.png": strToU8("x") });
  expect(newKeeper(failing).restore(file, {})).toBe(file);
});

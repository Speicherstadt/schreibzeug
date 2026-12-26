import { strToU8, unzipSync } from "fflate";
import { expect, it } from "vitest";
import { keepPictures, restorePictures } from "../src";
import { growth } from "./growth";
import { pack, relationship, relationships } from "./svg-parts";

/* Eine präparierte Datei von wenigen Kilobyte darf den Tab weder beim Öffnen noch beim Speichern anhalten. */

const RELATIONS = "word/_rels/document.xml.rels";
const linking = (links: string[]) =>
  pack({
    [RELATIONS]: relationships(
      ...links.map((link, index) => relationship(`rId${index}`, link, ' TargetMode="External"')),
    ),
  });
/** Die Datei aus x2t, in der die Platzhalter aus dieser hier als Bilder liegen. */
const savedFrom = (file: Uint8Array) => {
  const placeholders = Object.entries(unzipSync(file)).filter(([name]) => name.endsWith(".png"));
  return pack({
    "word/document.xml": '<a:blip r:embed="rId0"/>',
    [RELATIONS]: relationships(
      ...placeholders.map((_, index) => relationship(`rId${index}`, `media/image${index}.png`)),
    ),
    ...Object.fromEntries(placeholders.map(([, bytes], index) => [`word/media/image${index}.png`, bytes])),
  });
};

it("draws the same grey box only once for thousands of pictures", () => {
  const file = linking(Array.from({ length: 3000 }, (_, index) => `https://a.de/${index}.png`));
  const start = process.cpuUsage().user;
  const kept = keepPictures(file);
  const opened = process.cpuUsage().user;
  const restored = restorePictures(savedFrom(kept.file), new Set(kept.links));
  const saved = process.cpuUsage().user;
  expect(Object.keys(unzipSync(restored))).toEqual(["word/document.xml", RELATIONS]);
  expect((opened - start) / 1000).toBeLessThan(1000);
  expect((saved - opened) / 1000).toBeLessThan(1500);
}, 60_000);

it("puts back an address full of spaces in linear time", () => {
  const make = (length: number) => {
    const kept = keepPictures(linking([`a${" ".repeat(length)}b`]));
    return { file: savedFrom(kept.file), links: new Set(kept.links) };
  };
  expect(growth(({ file, links }) => restorePictures(file, links), make, 4000)).toBeLessThan(24);
}, 60_000);

it("keeps an address with every character XML and a replacement could trip over", () => {
  const link = "file://server/a b/&quot;$&amp;$1&#x41;'ü.png";
  const kept = keepPictures(linking([link]));
  const parts = unzipSync(restorePictures(savedFrom(kept.file), new Set(kept.links)));
  expect(parts[RELATIONS]).toEqual(
    strToU8(relationships(relationship("rId0", link, ' TargetMode="External"'))),
  );
});

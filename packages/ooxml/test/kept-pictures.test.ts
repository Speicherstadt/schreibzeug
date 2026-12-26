import { gzipSync, strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { hasPlaceholder, keepPictures, restorePictures } from "../src";
import { originalBehind, placeholderFor } from "../src/placeholder";
import { type Parts, pack, png, relationship, relationships } from "./svg-parts";

const LINK = "https://bilder.example.org/a.png?b=1&amp;c=$1";
const linked = (id: string, target = LINK) => relationship(id, target, ' TargetMode="External"');
const RELATIONS = "word/_rels/document.xml.rels";

const texts = (file: Uint8Array) =>
  Object.fromEntries(
    Object.entries(unzipSync(file)).map(([name, bytes]) => [
      name,
      name.endsWith(".png") ? bytes : strFromU8(bytes),
    ]),
  );
const placeholdersIn = (file: Uint8Array) =>
  Object.values(unzipSync(file)).filter((bytes) => hasPlaceholder({ bytes }));

/** Die Datei, wie x2t sie nach dem Öffnen und Speichern schreibt: der Platzhalter als eingebettetes Bild. */
const written = (placeholder: Uint8Array, more: Parts = {}) =>
  pack({
    "word/document.xml": '<a:blip r:embed="rId6"></a:blip><a:blip r:embed="rId7"/><a:blip r:embed="rId6"/>',
    [RELATIONS]: relationships(
      relationship("rId6", "media/image1.png"),
      relationship("rId7", "media/image2.png"),
    ),
    "word/media/image1.png": placeholder,
    "word/media/image2.png": png(1),
    ...more,
  });

describe("keepPictures", () => {
  it("puts one placeholder where x2t would load a picture, however often the address stands there", () => {
    const other =
      '<Relationship Id="rId3" Type="http://x/relationships/hyperlink" Target="https://a.de" TargetMode="External"/>';
    const { file, links } = keepPictures(
      pack({
        [RELATIONS]: relationships(linked("rId1"), other, relationship("rId4", "media/image1.png")),
        "word/_rels/header1.xml.rels": relationships(linked("rId1"), linked("rId2", "http://b.de/b.png")),
      }),
    );
    expect(links).toEqual([LINK, "http://b.de/b.png"]);
    const parts = texts(file);
    expect(parts[RELATIONS]).toBe(
      relationships(
        relationship("rId1", "/schreibzeug/link1.png"),
        other,
        relationship("rId4", "media/image1.png"),
      ),
    );
    expect(parts["word/_rels/header1.xml.rels"]).toBe(
      relationships(
        relationship("rId1", "/schreibzeug/link1.png"),
        relationship("rId2", "/schreibzeug/link2.png"),
      ),
    );
    expect(placeholdersIn(file)).toHaveLength(2);
  });

  it("returns the same bytes when no picture is linked, and when the file is no archive", () => {
    for (const file of [pack({ [RELATIONS]: relationships(relationship("rId1", "media/a.png")) }), png(1)])
      expect(keepPictures(file)).toEqual({ file, links: [] });
  });
});

describe("restorePictures", () => {
  const placeholder =
    placeholdersIn(keepPictures(pack({ [RELATIONS]: relationships(linked("rId1")) })).file)[0] ?? png();

  it("turns every use of the placeholder into the link again and leaves other pictures alone", () => {
    const parts = texts(restorePictures(written(placeholder), new Set([LINK])));
    expect(parts).toEqual({
      "word/document.xml": '<a:blip r:link="rId6"></a:blip><a:blip r:embed="rId7"/><a:blip r:link="rId6"/>',
      [RELATIONS]: relationships(linked("rId6"), relationship("rId7", "media/image2.png")),
      "word/media/image2.png": png(1),
    });
  });

  it("brings in no address that was not in the opened file", () => {
    const file = written(placeholder);
    expect(texts(restorePictures(file, new Set()))).toEqual(texts(file));
  });

  it("takes no picture for a placeholder that shows something else", () => {
    const disguised = new Uint8Array([...png(9), ...placeholder.subarray(placeholder.length - 200)]);
    const file = written(disguised);
    expect(texts(restorePictures(file, new Set([LINK])))).toEqual(texts(file));
  });
});

/** Der Kopf eines EMF von 30 × 10 mm (MS-EMF 2.2.9) und der eines WMF ohne Größe (MS-WMF 2.3.2.2), sonst nichts. */
const emf = ((): Uint8Array => {
  const view = new DataView(new ArrayBuffer(108));
  view.setUint32(0, 1, true);
  view.setInt32(32, 3000, true);
  view.setInt32(36, 1000, true);
  view.setUint32(40, 0x464d4520, true);
  return new Uint8Array(view.buffer);
})();
const wmf = new Uint8Array([1, 0, 9, 0, 0, 3, 0, 0]);

describe("metafiles", () => {
  const media = {
    "word/media/image1.emf": emf,
    "word/media/image2.tmp": wmf,
    "word/media/image3.EMZ": gzipSync(emf),
    "word/media/image4.wmz": gzipSync(wmf),
  };
  const kept = unzipSync(keepPictures(pack({ ...media, "docProps/thumbnail.wmf": wmf })).file);

  it("become placeholders of their shape, but not the preview of the whole file", () => {
    const { "docProps/thumbnail.wmf": thumbnail, ...pictures } = kept;
    expect(thumbnail).toEqual(wmf);
    const sizes = Object.values(pictures).map((picture) => {
      expect(hasPlaceholder({ picture })).toBe(true);
      const view = new DataView(picture.buffer, picture.byteOffset);
      return [view.getUint32(16), view.getUint32(20)];
    });
    expect(sizes).toEqual([
      [240, 80],
      [240, 180],
      [240, 180],
      [240, 180],
    ]);
  });

  it("come back byte by byte, under their own ending and with their type", () => {
    const names = Object.keys(media);
    const file = pack({
      "[Content_Types].xml":
        '<Types xmlns="x"><Default  Extension="png" ContentType="image/png"/><Default  Extension="wmf" ContentType="image/x-wmf"/></Types>',
      [RELATIONS]: relationships(
        ...names.map((_, index) => relationship(`rId${index}`, `media/image${index}.png`)),
      ),
      ...Object.fromEntries(
        names.map((name, index) => [`word/media/image${index}.png`, kept[name] ?? new Uint8Array()]),
      ),
    });
    const parts = unzipSync(restorePictures(file, new Set()));
    const endings = ["emf", "wmf", "emz", "wmz"];
    expect(Object.fromEntries(Object.entries(parts).filter(([name]) => name.includes("media/")))).toEqual(
      Object.fromEntries(
        Object.values(media).map((bytes, index) => [`word/media/image${index}.${endings[index]}`, bytes]),
      ),
    );
    expect(strFromU8(parts[RELATIONS] ?? new Uint8Array())).toBe(
      relationships(
        ...endings.map((ending, index) => relationship(`rId${index}`, `media/image${index}.${ending}`)),
      ),
    );
    const types = strFromU8(parts["[Content_Types].xml"] ?? new Uint8Array());
    expect([...types.matchAll(/Extension="([^"]*)"/g)].map(([, ending]) => ending).sort()).toEqual([
      "emf",
      "emz",
      "png",
      "wmf",
      "wmz",
    ]);
  });
});

it("finds the original behind a placeholder of any size, and none behind other pictures", () => {
  const original = png(1, 2, 3);
  for (const size of [
    undefined,
    { width: 0, height: 5 },
    { width: 9000, height: 1 },
    { width: 3, height: 70 },
  ])
    expect(originalBehind(placeholderFor(original, size))).toEqual(original);
  expect(originalBehind(png())).toBeUndefined();
  expect(originalBehind(new Uint8Array())).toBeUndefined();
});

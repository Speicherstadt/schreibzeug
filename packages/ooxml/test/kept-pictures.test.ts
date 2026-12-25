import { strFromU8, unzipSync } from "fflate";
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

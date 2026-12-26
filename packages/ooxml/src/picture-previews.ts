import { strFromU8, strToU8, zipSync } from "fflate";
import { type PictureKind, shownKind } from "./picture-formats";
import { crc32, isSame, originalBehind, standingFor } from "./placeholder";
import { rarePictures } from "./rare-pictures";
import { withReplaced } from "./replace";
import { hasEndlessPages } from "./tiff-pages";
import { boundedUnzip } from "./unzip";
import { XML_HEADER } from "./zip";

/*
 * Ein TIFF zeigt der Browser nicht, x2t aber macht daraus beim Öffnen ein JPEG oder PNG, höchstens 1200 Bildpunkte
 * breit (core v9.3.2, OOXML/Binary/Presentation/imagemanager.cpp), und das stünde nach dem Speichern statt des
 * Originals in der Datei. Also zeichnet x2t es vorher, in einem eigenen kleinen Dokument, und das Ergebnis kommt als
 * Vorschau an die Stelle des Originals. Hinter ihrem Ende steht eine Kennung, an der das Speichern sie erkennt.
 */

/** Eine Vorschau, wie sie im Dokument liegt, und das Bild, für das sie steht. */
export type Preview = { picture: Uint8Array; kind: PictureKind; original: Uint8Array };
/** Nach der Kennung; für alle, die dieselbe Datei öffnen, dieselbe. */
export type Previews = Map<string, Preview>;

/** Öffnet eine .docx mit x2t und gibt heraus, was es aus ihren Bildern macht. */
export type Draw = (docx: Uint8Array) => Promise<Record<string, Uint8Array>>;

const START = "preview:";

/** Die Vorschau, zu der dieses Bild gehört, wenn es noch genau so aussieht; ein präpariertes zeigte sonst etwas anderes. */
export const previewOf = (picture: Uint8Array, previews: Previews): Preview | undefined => {
  const behind = originalBehind(picture);
  if (!behind || behind.length > 40) return undefined;
  const preview = previews.get(strFromU8(behind).slice(START.length));
  return preview && isSame(picture, preview.picture) ? preview : undefined;
};

/** Ob hinter dem Bild eine Kennung steht: Es ist zu sehen, anders als hinter einem Platzhalter. */
export const isPreview = (behind: Uint8Array) => strFromU8(behind.subarray(0, START.length)) === START;

/**
 * Die Bilder ohne die Kennung hinter jeder Vorschau, die nicht in `known` steht: In einem PDF, einer .odt oder einem
 * anderen Dokument, in das sie kopiert ist, sucht sie niemand mehr.
 */
export const withoutPreviewKeys = (
  media: Record<string, Uint8Array>,
  known: Previews = new Map(),
): Record<string, Uint8Array> =>
  Object.fromEntries(
    Object.entries(media).map(([name, picture]) => {
      const behind = originalBehind(picture);
      const isLeft = behind && isPreview(behind) && !previewOf(picture, known);
      return [name, isLeft ? picture.slice(0, behind.byteOffset - picture.byteOffset) : picture];
    }),
  );

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";
const SHAPE =
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="900000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>';

const drawing = (index: number) =>
  `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="900000" cy="900000"/><wp:docPr id="${index}" name="${index}"/><a:graphic><a:graphicData uri="${DRAWING}/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${index}" name="${index}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>${SHAPE}</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

const relationships = (inner: string) =>
  strToU8(`${XML_HEADER}<Relationships xmlns="${PACKAGE}/relationships">${inner}</Relationships>`);

/** Eine .docx nur mit diesen Bildern; x2t nummeriert sie beim Öffnen in ihrer Reihenfolge, ab 1. */
const sheetOf = (pictures: Uint8Array[]): Uint8Array => {
  const numbers = pictures.map((_, index) => index + 1);
  return zipSync(
    {
      "[Content_Types].xml": strToU8(
        `${XML_HEADER}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="tiff" ContentType="image/tiff"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      ),
      "_rels/.rels": relationships(
        `<Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/>`,
      ),
      "word/document.xml": strToU8(
        `${XML_HEADER}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${OFFICE}" xmlns:wp="${DRAWING}/wordprocessingDrawing" xmlns:a="${DRAWING}/main" xmlns:pic="${DRAWING}/picture"><w:body>${numbers.map(drawing).join("")}</w:body></w:document>`,
      ),
      "word/_rels/document.xml.rels": relationships(
        numbers
          .map((n) => `<Relationship Id="rId${n}" Type="${OFFICE}/image" Target="media/bild${n}.tiff"/>`)
          .join(""),
      ),
      ...Object.fromEntries(pictures.map((picture, index) => [`word/media/bild${index + 1}.tiff`, picture])),
    },
    { level: 0 },
  );
};

/**
 * Die Datei, in der statt jedes Bilds, das nur x2t zeichnen kann, dessen Vorschau steht; was dazu gehört, kommt in
 * `previews`. Scheitert x2t an einem davon, bleibt die Datei, wie sie ist, und `keepPictures` nimmt Platzhalter.
 */
export const previewPictures = async (
  file: Uint8Array,
  draw: Draw,
  previews: Previews,
): Promise<Uint8Array> => {
  try {
    const names = rarePictures(file, (beginning) => shownKind(beginning) !== undefined);
    if (names.size === 0) return file;
    const originals = Object.entries(boundedUnzip(file, (name) => names.has(name)));
    if (originals.some(([, original]) => hasEndlessPages(original))) throw new Error("A TIFF never ends.");
    const drawn = await draw(sheetOf(originals.map(([, original]) => original)));
    const made = originals.map(([name, original], index) => {
      const picture = drawn[`image${index + 1}.jpg`] ?? drawn[`image${index + 1}.png`];
      const kind = shownKind(original);
      if (!picture?.length || !kind) throw new Error(`The converter drew nothing for ${name}.`);
      const key = `${index + 1}-${[...crc32(original)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      return { name, key, preview: { picture: standingFor(picture, strToU8(START + key)), kind, original } };
    });
    for (const { key, preview } of made) previews.set(key, preview);
    return withReplaced(file, Object.fromEntries(made.map(({ name, preview }) => [name, preview.picture])));
  } catch (error) {
    console.warn("The converter could not draw every picture of the file.", error);
    return file;
  }
};

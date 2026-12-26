import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  insertImageFromMenu,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { solidPng } from "./png";

/* Eine .docx, .xlsx oder .pptx mit einem Bild, wie Office sie schreibt, für die Tests zu SVG, EMF, WMF, TIFF und Links. */

export type Parts = Record<string, Uint8Array>;

export const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";
const SVG_NAME = 'uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"';
const SVG_NAMESPACE = "http://schemas.microsoft.com/office/drawing/2016/SVG/main";

type Target = [id: string, type: string, target: string];
const relationship = ([id, type, target]: Target) =>
  `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`;
const relationships = (...targets: Target[]) =>
  strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets.map(relationship).join("")}</Relationships>`,
  );

export type Kind = "docx" | "xlsx" | "pptx";
/** `main`: das Bild in der Datei, oder die Adresse, unter der es liegen soll (`r:link` wie in Word). */
export type Pictures = { main: [extension: string, bytes: Uint8Array] | string; svg?: Uint8Array };

export const blip = ({ main, svg }: Pictures) =>
  `<a:blip r:${typeof main === "string" ? "link" : "embed"}="bild" xmlns:r="${OFFICE}">${svg ? `<a:extLst><a:ext ${SVG_NAME}><asvg:svgBlip xmlns:asvg="${SVG_NAMESPACE}" r:embed="symbol"/></a:ext></a:extLst>` : ""}</a:blip><a:stretch><a:fillRect/></a:stretch>`;
export const shape =
  '<a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="1800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
export const picture = (prefix: string, pictures: Pictures) =>
  `<${prefix}:pic><${prefix}:nvPicPr><${prefix}:cNvPr id="90" name="Symbol"/><${prefix}:cNvPicPr/>${prefix === "p" ? "<p:nvPr/>" : ""}</${prefix}:nvPicPr><${prefix}:blipFill>${blip(pictures)}</${prefix}:blipFill><${prefix}:spPr>${shape}</${prefix}:spPr></${prefix}:pic>`;

/** Je Format: die Vorlage aus test-files, wo Bilder liegen, und was das Bild in einen ihrer Teile setzt. */
const FORMATS: Record<
  Kind,
  { source: string; folder: string; relations: string; put: (edit: Edit, pictures: Pictures) => Parts }
> = {
  docx: {
    source: "hello.docx",
    folder: "word",
    relations: "word/_rels/document.xml.rels",
    put: (edit, pictures) => {
      edit(
        "word/document.xml",
        "<w:body>",
        `<w:body><w:p><w:r><w:drawing><wp:inline xmlns:wp="${DRAWING}/wordprocessingDrawing"><wp:extent cx="1800000" cy="1800000"/><wp:docPr id="90" name="Symbol"/><a:graphic xmlns:a="${DRAWING}/main"><a:graphicData uri="${DRAWING}/picture">${picture("pic", pictures).replace("<pic:pic>", `<pic:pic xmlns:pic="${DRAWING}/picture">`)}</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
      );
      return {};
    },
  },
  pptx: {
    source: "vortrag.pptx",
    folder: "ppt",
    relations: "ppt/slides/_rels/slide1.xml.rels",
    put: (edit, pictures) => {
      edit("ppt/slides/slide1.xml", "</p:spTree>", `${picture("p", pictures)}</p:spTree>`);
      return {};
    },
  },
  xlsx: {
    source: "preise.xlsx",
    folder: "xl",
    relations: "xl/drawings/_rels/drawing1.xml.rels",
    put: (edit, pictures) => {
      edit(
        "xl/worksheets/sheet1.xml",
        "</worksheet>",
        `<drawing r:id="rId1" xmlns:r="${OFFICE}"/></worksheet>`,
      );
      edit(
        "[Content_Types].xml",
        "</Types>",
        '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>',
      );
      return {
        "xl/worksheets/_rels/sheet1.xml.rels": relationships(["rId1", "drawing", "../drawings/drawing1.xml"]),
        "xl/drawings/drawing1.xml": strToU8(
          `<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>7</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="1800000" cy="1800000"/>${picture("xdr", pictures)}<xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`,
        ),
      };
    },
  },
};
type Edit = (part: string, from: string, to: string) => void;

/** Die Vorlage mit einem Bild namens „Symbol“, 5 cm breit und hoch. */
export const fileWith = async (kind: Kind, pictures: Pictures): Promise<Uint8Array> => {
  const { source, folder, relations, put } = FORMATS[kind];
  const parts: Parts = unzipSync(await readFile(join(import.meta.dirname, "../test-files", source)));
  const edit: Edit = (part, from, to) => {
    const xml = strFromU8(parts[part] ?? new Uint8Array());
    if (!xml.includes(from)) throw new Error(`No ${from} in ${part}`);
    parts[part] = strToU8(xml.replace(from, to));
  };
  const types = {
    png: "image/png",
    svg: "image/svg+xml",
    emf: "image/x-emf",
    wmf: "image/x-wmf",
    tiff: "image/tiff",
    pict: "image/pict",
    svm: "image/x-svm",
    bmp: "image/bmp",
  };
  for (const [name, type] of Object.entries(types))
    if (!strFromU8(parts["[Content_Types].xml"] ?? new Uint8Array()).includes(`Extension="${name}"`))
      edit("[Content_Types].xml", "</Types>", `<Default Extension="${name}" ContentType="${type}"/></Types>`);
  Object.assign(parts, put(edit, pictures));
  const { main, svg } = pictures;
  const inside = typeof main === "string" ? undefined : `${folder}/media/bild.${main[0]}`;
  const targets: Target[] = [
    ["bild", "image", inside ? `/${inside}` : `${main}" TargetMode="External`],
    ...(svg ? [["symbol", "image", `/${folder}/media/symbol.svg`] satisfies Target] : []),
  ];
  if (parts[relations])
    edit(relations, "</Relationships>", `${targets.map(relationship).join("")}</Relationships>`);
  else parts[relations] = relationships(...targets);
  if (inside) parts[inside] = main[1] as Uint8Array;
  if (svg) parts[`${folder}/media/symbol.svg`] = svg;
  return zipSync(parts);
};

/** Lädt die Datei hoch und öffnet sie. */
export const openMade = async (page: Page, testInfo: TestInfo, name: string, bytes: Uint8Array) => {
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath(name);
  await writeFile(path, bytes);
  await upload(page, path, name);
  await openDocument(page, name, collectErrors(page));
};

/** Speichert und liest die Datei vom Server. */
export const savedParts = async (page: Page): Promise<Parts> => {
  await save(page);
  return unzipSync(await storedDocx(page, openFileId(page)));
};

/** Ändert das Dokument mit einem zweiten Bild, speichert es und liest die Datei vom Server. */
export const changeAndSave = async (page: Page): Promise<Parts> => {
  await insertImageFromMenu(page, solidPng(30, 30, [0, 160, 0]));
  return savedParts(page);
};

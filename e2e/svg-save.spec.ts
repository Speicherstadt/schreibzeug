import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  expectEditorReady,
  insertImageFromMenu,
  openDocument,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";
import { solidPng } from "./png";

/**
 * Dateien mit einem SVG speichern (packages/ooxml/src/svg-pictures.ts): Der Konverter brach daran ab,
 * „Nicht gespeichert: memory access out of bounds“, auch wenn niemand das Bild angefasst hatte.
 */

type Parts = Record<string, Uint8Array>;

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";
const SVG_NAME = 'uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"';
const SVG_NAMESPACE = "http://schemas.microsoft.com/office/drawing/2016/SVG/main";

/** Ein Symbol, wie Office es ablegt: ein SVG und daneben ein PNG für Programme, die keins lesen. */
const SVG = strToU8(
  '<svg viewBox="0 0 96 96" width="96" height="96" xmlns="http://www.w3.org/2000/svg" id="Icons_User"><path d="M4 4 92 4 92 92 4 92Z" fill="#0000C8"/></svg>',
);

const relationships = (...targets: [id: string, type: string, target: string][]) =>
  strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets.map(([id, type, target]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`).join("")}</Relationships>`,
  );

type Kind = "docx" | "xlsx" | "pptx";
type Pictures = { main: [extension: string, bytes: Uint8Array]; svg?: Uint8Array };

const blip = ({ svg }: Pictures) =>
  `<a:blip r:embed="bild" xmlns:r="${OFFICE}">${svg ? `<a:extLst><a:ext ${SVG_NAME}><asvg:svgBlip xmlns:asvg="${SVG_NAMESPACE}" r:embed="symbol"/></a:ext></a:extLst>` : ""}</a:blip><a:stretch><a:fillRect/></a:stretch>`;
const shape =
  '<a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="1800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
const picture = (prefix: string, pictures: Pictures) =>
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

const fileWith = async (kind: Kind, pictures: Pictures): Promise<Uint8Array> => {
  const { source, folder, relations, put } = FORMATS[kind];
  const parts: Parts = unzipSync(await readFile(join(import.meta.dirname, "../test-files", source)));
  const edit: Edit = (part, from, to) => {
    const xml = strFromU8(parts[part] ?? new Uint8Array());
    if (!xml.includes(from)) throw new Error(`No ${from} in ${part}`);
    parts[part] = strToU8(xml.replace(from, to));
  };
  const [extension, bytes] = pictures.main;
  const types = { png: "image/png", svg: "image/svg+xml" };
  for (const [name, type] of Object.entries(types))
    if (!strFromU8(parts["[Content_Types].xml"] ?? new Uint8Array()).includes(`Extension="${name}"`))
      edit("[Content_Types].xml", "</Types>", `<Default Extension="${name}" ContentType="${type}"/></Types>`);
  Object.assign(parts, put(edit, pictures));
  const targets = [
    ["bild", "image", `/${folder}/media/bild.${extension}`],
    ...(pictures.svg ? [["symbol", "image", `/${folder}/media/symbol.svg`]] : []),
  ] as [string, string, string][];
  if (parts[relations])
    edit(
      relations,
      "</Relationships>",
      `${targets.map(([id, type, target]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`).join("")}</Relationships>`,
    );
  else parts[relations] = relationships(...targets);
  parts[`${folder}/media/bild.${extension}`] = bytes;
  if (pictures.svg) parts[`${folder}/media/symbol.svg`] = pictures.svg;
  return zipSync(parts);
};

const openMade = async (page: Page, testInfo: TestInfo, name: string, bytes: Uint8Array) => {
  await openOwnFolder(page, testInfo);
  const path = testInfo.outputPath(name);
  await writeFile(path, bytes);
  await upload(page, path, name);
  await openDocument(page, name, collectErrors(page));
};

/** Ändert das Dokument mit einem zweiten Bild, speichert es und liest die Datei vom Server. */
const changeAndSave = async (page: Page): Promise<Parts> => {
  await insertImageFromMenu(page, solidPng(30, 30, [0, 160, 0]));
  await save(page);
  return unzipSync(await storedDocx(page, page.url().match(/[0-9a-f-]{36}/)?.[0] ?? ""));
};

type Stored = { extension: string | undefined; bytes: Uint8Array };

/** Was in der Datei für das Bild „Symbol“ steht: das Bild und, wenn es eins gibt, das SVG daneben. */
const symbolIn = (parts: Parts): { main?: Stored | undefined; svg?: Stored | undefined } => {
  for (const [path, bytes] of Object.entries(parts).filter(([name]) => name.endsWith(".xml"))) {
    const [, blipXml] = /name="Symbol".*?(<a:blip .*?<\/a:blip>)/s.exec(strFromU8(bytes)) ?? [];
    if (!blipXml) continue;
    const relations = strFromU8(parts[path.replace(/([^/]+)$/, "_rels/$1.rels")] ?? new Uint8Array());
    const target = (id: string | undefined): Stored | undefined => {
      const name = id && new RegExp(`Id="${id}"[^>]*Target="[^"]*?(media/[^"]+)"`).exec(relations)?.[1];
      const [part, file] = Object.entries(parts).find(([other]) => name && other.endsWith(`/${name}`)) ?? [];
      return part && file ? { extension: part.split(".").at(-1), bytes: file } : undefined;
    };
    return {
      main: target(/<a:blip r:embed="([^"]*)"/.exec(blipXml)?.[1]),
      svg: target(/svgBlip[^>]*r:embed="([^"]*)"/.exec(blipXml)?.[1]),
    };
  }
  throw new Error("The picture is gone.");
};

for (const kind of ["docx", "xlsx", "pptx"] as const) {
  test(`a .${kind} with an SVG and a PNG beside it, as Office writes it, can be saved again and again`, async ({
    page,
  }, testInfo) => {
    const png = solidPng(96, 96, [0, 0, 200]);
    await openMade(page, testInfo, `symbol.${kind}`, await fileWith(kind, { main: ["png", png], svg: SVG }));
    const first = symbolIn(await changeAndSave(page));
    expect(strFromU8(first.svg?.bytes ?? new Uint8Array())).toBe(strFromU8(SVG));
    expect(first.main?.extension).toBe("png");
    expect([...(first.main?.bytes ?? [])]).toEqual([...png]);

    await page.reload();
    await expectEditorReady(page, collectErrors(page));
    const second = symbolIn(await changeAndSave(page));
    expect(strFromU8(second.svg?.bytes ?? new Uint8Array())).toBe(strFromU8(SVG));
    expect([...(second.main?.bytes ?? [])]).toEqual([...png]);
  });
}

test("a .docx with nothing but an SVG that takes forever to draw can be saved", async ({
  page,
}, testInfo) => {
  // Neun Ebenen, die jede die vorige zehnmal zeigen: Eine Milliarde Rechtecke in 1 KB.
  const levels = Array.from(
    { length: 9 },
    (_, level) => `<g id="g${level + 1}">${`<use href="#g${level}"/>`.repeat(10)}</g>`,
  );
  const svg = strToU8(
    strFromU8(SVG).replace(
      "</svg>",
      `<defs><rect id="g0" width="9" height="9"/>${levels.join("")}</defs><use href="#g9"/></svg>`,
    ),
  );
  await openMade(page, testInfo, "svg.docx", await fileWith("docx", { main: ["svg", svg] }));
  const saved = symbolIn(await changeAndSave(page));
  expect(strFromU8(saved.svg?.bytes ?? new Uint8Array())).toBe(strFromU8(svg));
  expect(saved.main?.extension).toBe("png");
});

test("an SVG used again on the next slide and as a fill stays one there too", async ({ page }, testInfo) => {
  const pictures = { main: ["png", solidPng(96, 96, [0, 0, 200])], svg: SVG } satisfies Pictures;
  const parts: Parts = unzipSync(await fileWith("pptx", pictures));
  const slides = {
    2: picture("p", pictures),
    3: `<p:sp><p:nvSpPr><p:cNvPr id="91" name="Form"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${shape}<a:blipFill>${blip(pictures)}</a:blipFill></p:spPr></p:sp>`,
  };
  const add = (part: string, end: string, xml: string) => {
    parts[part] = strToU8(strFromU8(parts[part] ?? new Uint8Array()).replace(end, `${xml}${end}`));
  };
  for (const [slide, xml] of Object.entries(slides)) {
    add(`ppt/slides/slide${slide}.xml`, "</p:spTree>", xml);
    add(
      `ppt/slides/_rels/slide${slide}.xml.rels`,
      "</Relationships>",
      `<Relationship Id="bild" Type="${OFFICE}/image" Target="/ppt/media/bild.png"/><Relationship Id="symbol" Type="${OFFICE}/image" Target="/ppt/media/symbol.svg"/>`,
    );
  }
  await openMade(page, testInfo, "mehrmals.pptx", zipSync(parts));
  for (const time of ["first", "second"]) {
    const saved = await changeAndSave(page);
    for (const slide of [1, 2, 3]) {
      const id = /svgBlip[^>]*r:embed="([^"]*)"/.exec(
        strFromU8(saved[`ppt/slides/slide${slide}.xml`] ?? new Uint8Array()),
      )?.[1];
      const relations = strFromU8(saved[`ppt/slides/_rels/slide${slide}.xml.rels`] ?? new Uint8Array());
      const target = new RegExp(`Id="${id}"[^>]*Target="\\.\\./(media/[^"]+)"`).exec(relations)?.[1];
      expect(strFromU8(saved[`ppt/${target}`] ?? new Uint8Array()), `${time} time, slide ${slide}`).toBe(
        strFromU8(SVG),
      );
    }
    await page.reload();
    await expectEditorReady(page, collectErrors(page));
  }
});

import { expect, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { collectErrors, expectEditorReady } from "./app";
import {
  blip,
  changeAndSave,
  fileWith,
  OFFICE,
  openMade,
  type Parts,
  type Pictures,
  picture,
  shape,
} from "./office-picture";
import { solidPng } from "./png";

/**
 * Dateien mit einem SVG speichern (packages/ooxml/src/svg-pictures.ts): Der Konverter brach daran ab,
 * „Nicht gespeichert: memory access out of bounds“, auch wenn niemand das Bild angefasst hatte.
 */

/** Ein Symbol, wie Office es ablegt: ein SVG und daneben ein PNG für Programme, die keins lesen. */
const SVG = strToU8(
  '<svg viewBox="0 0 96 96" width="96" height="96" xmlns="http://www.w3.org/2000/svg" id="Icons_User"><path d="M4 4 92 4 92 92 4 92Z" fill="#0000C8"/></svg>',
);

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

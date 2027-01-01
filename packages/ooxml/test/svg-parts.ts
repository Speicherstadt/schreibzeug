import { strFromU8, strToU8, zipSync } from "fflate";
import type { SvgFallbacks } from "../src";

/* Teile einer Datei mit einem SVG, für die Tests zu svg-pictures.ts und svg-fallbacks.ts. */

export const png = (...pixels: number[]) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...pixels]);
export const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2]);
export const svg = strToU8("<svg/>");
/** Die Bilder neben den SVG, wie `svgFallbacks` sie findet. */
export const beside = (...pairs: [svg: Uint8Array, picture: Uint8Array][]): SvgFallbacks =>
  new Map(pairs.map(([one, picture]) => [strFromU8(one, true), picture]));

export const reference = (id: string, end = "/>") =>
  `<a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${id}"${end}</a:ext>`;
/** Ein Bild mit SVG, wie x2t es schreibt. */
export const blip = (picture: string, beside: string) =>
  `<a:blip r:embed="${picture}"><a:extLst>${reference(beside, "></asvg:svgBlip>")}</a:extLst></a:blip>`;
export const relationship = (id: string, target: string, more = "") =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}"${more}/>`;
export const relationships = (...inner: string[]) => `<Relationships>${inner.join("")}</Relationships>`;

export type Parts = Record<string, string | Uint8Array>;
export const pack = (parts: Parts) =>
  zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([name, part]) => [name, typeof part === "string" ? strToU8(part) : part]),
    ),
  );

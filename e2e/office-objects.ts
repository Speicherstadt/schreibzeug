import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { fileWith, OFFICE, type Parts, picture } from "./office-picture";
import { solidPng } from "./png";

/* Tabellen und Filme in einer .docx oder .pptx, wie Office sie schreibt; ihr Vorschaubild ist blau. */

const PREVIEW = { main: ["png", solidPng(60, 60, [0, 0, 200])] satisfies [string, Uint8Array] };
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/main";

const changed = (parts: Parts, part: string, from: string | RegExp, to: string) => {
  const xml = strFromU8(parts[part] ?? new Uint8Array());
  const edited = xml.replace(from, () => to);
  if (edited === xml) throw new Error(`No ${from} in ${part}`);
  parts[part] = strToU8(edited);
};

/** Die Vorlage mit Vorschaubild und einer Beziehung „quelle“, dazu das, was `change` daraus macht. */
const fileWithSource = async (
  kind: "docx" | "pptx",
  { type, target, external = true }: { type: string; target: string; external?: boolean },
  change: (parts: Parts) => void,
): Promise<Uint8Array> => {
  const parts: Parts = unzipSync(await fileWith(kind, PREVIEW));
  const relations = kind === "docx" ? "word/_rels/document.xml.rels" : "ppt/slides/_rels/slide1.xml.rels";
  const mode = external ? ' TargetMode="External"' : "";
  changed(
    parts,
    relations,
    "</Relationships>",
    `<Relationship Id="quelle" Type="${OFFICE}/${type}" Target="${target}"${mode}/></Relationships>`,
  );
  change(parts);
  return zipSync(parts);
};

const wordObject = (type: "Link" | "Embed") =>
  `<w:object w:dxaOrig="3000" w:dyaOrig="1500"><v:shape xmlns:v="urn:schemas-microsoft-com:vml" id="_x0000_i1025" style="width:150pt;height:75pt"><v:imagedata r:id="bild" xmlns:r="${OFFICE}"/></v:shape><o:OLEObject xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="${OFFICE}" Type="${type}" ProgID="Excel.Sheet.12" ShapeID="_x0000_i1025" DrawAspect="Content" ObjectID="_1" r:id="quelle"${type === "Link" ? ' UpdateMode="Always"' : ""}/></w:object>`;

const slideObject = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="91" name="Tabelle"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="1800000"/></p:xfrm><a:graphic xmlns:a="${DRAWING}"><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"><p:oleObj name="Arbeitsblatt" r:id="quelle" xmlns:r="${OFFICE}" imgW="1800000" imgH="1800000" progId="Excel.Sheet.12"><p:link updateAutomatic="1"/>${picture("p", PREVIEW)}</p:oleObj></a:graphicData></a:graphic></p:graphicFrame>`;

/** Mit einer Tabelle, deren Datei unter dieser Adresse liegt. */
export const withLinkedSheet = (kind: "docx" | "pptx", target: string): Promise<Uint8Array> =>
  fileWithSource(kind, { type: "oleObject", target }, (parts) => {
    if (kind === "docx")
      changed(parts, "word/document.xml", /<w:drawing>.*?<\/w:drawing>/s, wordObject("Link"));
    else changed(parts, "ppt/slides/slide1.xml", /<p:pic>.*?<\/p:pic>/s, slideObject);
  });

/** Eine .docx, in der diese .xlsx eingebettet ist. */
export const withEmbeddedSheet = (sheet: Uint8Array): Promise<Uint8Array> =>
  fileWithSource("docx", { type: "package", target: "embeddings/tabelle.xlsx", external: false }, (parts) => {
    parts["word/embeddings/tabelle.xlsx"] = sheet;
    changed(
      parts,
      "[Content_Types].xml",
      "</Types>",
      '<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/></Types>',
    );
    changed(parts, "word/document.xml", /<w:drawing>.*?<\/w:drawing>/s, wordObject("Embed"));
  });

/** Eine .pptx mit einem Film oder Ton, der unter dieser Adresse liegt. */
export const withLinkedMedia = (type: "video" | "audio", target: string): Promise<Uint8Array> =>
  fileWithSource("pptx", { type, target }, (parts) =>
    changed(
      parts,
      "ppt/slides/slide1.xml",
      /(?<=<p:cNvPicPr\/>)<p:nvPr\/>/,
      `<p:nvPr><a:${type}File r:link="quelle" xmlns:a="${DRAWING}" xmlns:r="${OFFICE}"/></p:nvPr>`,
    ),
  );

/** Verweise auf Filme und Töne in der Datei selbst, die es dort nicht gibt; PowerPoint hielte sie für beschädigt. */
export const missingIn = (parts: Parts) =>
  Object.entries(parts)
    .filter(([name]) => name.endsWith(".rels"))
    .flatMap(
      ([, bytes]) => strFromU8(bytes).match(/<Relationship\s[^>]*\/(?:media|video|audio)"[^>]*>/g) ?? [],
    )
    .filter((relation) => !relation.includes('TargetMode="External"'))
    .filter((relation) => !parts[`ppt/media/${/\sTarget="[^"]*\/([^"/]*)"/.exec(relation)?.[1]}`]);

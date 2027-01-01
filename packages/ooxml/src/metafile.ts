import type { Size } from "./placeholder";

/*
 * EMF und WMF, die Vektorbilder von Windows, und beide gepackt, wie Office sie auch ablegt. Woran sie zu erkennen
 * sind, steht wie in x2t (core v9.3.2, DesktopEditor/raster/ImageFileFormatChecker.cpp isEmfFile, isWmfFile).
 */

export type MetafileKind = "emf" | "wmf" | "emz" | "wmz";

/** Die Typen, unter denen Office sie in [Content_Types].xml führt. */
export const METAFILE_TYPES: Record<MetafileKind, string> = {
  emf: "image/x-emf",
  wmf: "image/x-wmf",
  emz: "image/x-emz",
  wmz: "image/x-wmz",
};

const startsWith = (bytes: Uint8Array, start: readonly number[], at = 0) =>
  start.every((byte, index) => bytes[at + index] === byte);

const isEmf = (bytes: Uint8Array) =>
  startsWith(bytes, [1, 0, 0, 0]) && startsWith(bytes, [0x20, 0x45, 0x4d, 0x46], 40);
/** Mit dem Kopf von Aldus, der die Größe nennt. */
const isPlaceable = (bytes: Uint8Array) => startsWith(bytes, [0xd7, 0xcd, 0xc6, 0x9a, 0, 0]);
const isWmf = (bytes: Uint8Array) => isPlaceable(bytes) || startsWith(bytes, [1, 0, 9, 0, 0, 3]);
const isGzip = (bytes: Uint8Array) => startsWith(bytes, [0x1f, 0x8b, 8]);

/** Was für ein Metafile dieser Teil ist, nach seinem Anfang; gepackt sagt es nur der Name. */
export const metafileKind = (name: string, bytes: Uint8Array): MetafileKind | undefined => {
  if (isEmf(bytes)) return "emf";
  if (isWmf(bytes)) return "wmf";
  if (!isGzip(bytes)) return undefined;
  return (["emz", "wmz"] as const).find((kind) => name.toLowerCase().endsWith(`.${kind}`));
};

/** Die Maße aus dem Kopf (MS-EMF 2.2.9 `Frame`, MS-WMF 2.3.2.3 `BoundingBox`), wenn er sie nennt. */
export const metafileSize = (bytes: Uint8Array): Size | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const sizeOf = (left: number, top: number, right: number, bottom: number): Size => ({
    width: Math.abs(right - left),
    height: Math.abs(bottom - top),
  });
  if (isEmf(bytes))
    return sizeOf(
      view.getInt32(24, true),
      view.getInt32(28, true),
      view.getInt32(32, true),
      view.getInt32(36, true),
    );
  if (!isPlaceable(bytes) || bytes.length < 14) return undefined;
  return sizeOf(
    view.getInt16(6, true),
    view.getInt16(8, true),
    view.getInt16(10, true),
    view.getInt16(12, true),
  );
};

/**
 * Wo keine Einstellung hinreicht, wird das WebAssembly der Engine im übersetzten Code geändert (keep-pdf-strings.ts,
 * write-pdf-author.ts), an Stellen, die ihre Bytes finden.
 */

export const NOP = 0x01;

/** Der Code, der ersetzt wird, und was um ihn herum steht, damit nichts anderes passt. */
export type Place = { before: number[]; code: number[]; after: number[] };

/** Dasselbe Modul mit anderem Code an dieser Stelle, gleich lang; bricht ab, wenn es sie nicht genau einmal gibt. */
export const replaceOnce = (
  wasm: Uint8Array,
  { before, code, after }: Place,
  replacement: number[],
  moved: string,
): Uint8Array<ArrayBuffer> => {
  const source = Buffer.from(wasm.buffer, wasm.byteOffset, wasm.byteLength);
  const place = Buffer.from([...before, ...code, ...after]);
  const found = source.indexOf(place);
  if (found < 0 || source.indexOf(place, found + 1) >= 0) throw new Error(moved);
  const patched = new Uint8Array(wasm);
  patched.set(
    [...replacement, ...Array<number>(code.length - replacement.length).fill(NOP)],
    found + before.length,
  );
  return patched;
};

export const checkValid = (wasm: Uint8Array<ArrayBuffer>, broken: string): Uint8Array<ArrayBuffer> => {
  if (!WebAssembly.validate(wasm)) throw new Error(broken);
  return wasm;
};

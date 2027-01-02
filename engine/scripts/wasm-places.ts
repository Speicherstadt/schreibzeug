/**
 * The engine's WebAssembly is changed where no setting reaches (keep-pdf-strings.ts, write-pdf-author.ts): in the
 * compiled code, at places found by their bytes.
 */

export const NOP = 0x01;

/** Code to replace, and what stands around it, so that nothing else matches. */
export type Place = { before: number[]; code: number[]; after: number[] };

/** The same module with other code at this place, in the same length; stops unless the place is there exactly once. */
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

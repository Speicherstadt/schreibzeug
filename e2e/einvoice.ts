import { execFileSync } from "node:child_process";
import type { EmbeddedInvoice } from "@schreibzeug/einvoice";

/**
 * Runs `readEmbeddedInvoice` in Bun: Playwright executes specs under Node.js, whose native
 * type-stripping refuses `.ts` sources inside `node_modules/@speicherstadt/einvoice`.
 */
export const readEmbeddedInvoice = async (pdf: Uint8Array): Promise<EmbeddedInvoice | null> => {
  const out = execFileSync(
    "bun",
    [
      "-e",
      `import { readEmbeddedInvoice } from "@schreibzeug/einvoice";
const chunks = [];
for await (const chunk of Bun.stdin.stream()) chunks.push(chunk);
const pdf = Buffer.concat(chunks);
process.stdout.write(JSON.stringify(await readEmbeddedInvoice(pdf)));`,
    ],
    {
      input: Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return JSON.parse(out) as EmbeddedInvoice | null;
};

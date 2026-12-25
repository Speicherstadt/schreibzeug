import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import type { EmbeddedInvoice } from "@schreibzeug/einvoice";

/** „Datei → Als E-Rechnung (ZUGFeRD) …“ im offenen Textdokument. */
export const openDialog = async (page: Page) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: "Als E-Rechnung (ZUGFeRD) …" }).click();
  return page.getByRole("dialog", { name: "Als E-Rechnung (ZUGFeRD)" });
};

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

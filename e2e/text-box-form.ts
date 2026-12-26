import { writeFile } from "node:fs/promises";
import type { TestInfo } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

/** Eine leere Seite mit einem Formularfeld oben; in der Mitte ist Platz für ein Textfeld. */
export const blankForm = async (testInfo: TestInfo, field: string) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  pdf.getForm().createTextField(field).addToPage(sheet, { x: 60, y: 760, width: 420, height: 26 });
  const path = testInfo.outputPath("formular.pdf");
  await writeFile(path, await pdf.save());
  return path;
};

/** Zwei einzeilige Formularfelder untereinander. */
export const twoFields = async (testInfo: TestInfo, first: string, second: string) => {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  for (const [index, name] of [first, second].entries())
    pdf
      .getForm()
      .createTextField(name)
      .addToPage(sheet, { x: 60, y: 760 - 50 * index, width: 420, height: 26 });
  const path = testInfo.outputPath("felder.pdf");
  await writeFile(path, await pdf.save());
  return path;
};

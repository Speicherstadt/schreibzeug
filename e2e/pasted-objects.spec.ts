import { expect, test } from "@playwright/test";
import { strFromU8 } from "fflate";
import { collectErrors, createFile, expectEditorReady } from "./app";
import { missingIn, withLinkedMedia, withLinkedSheet } from "./office-objects";
import { openMade, type Parts, savedParts } from "./office-picture";
import { allowClipboard, frame, paste } from "./pasted-pictures";

/**
 * Ein verknüpfter Film und eine verknüpfte Tabelle, in ein anderes Dokument eingefügt: Dort bleiben weder die Adresse
 * noch die Kennung, die ihren Platz hielt (packages/ooxml/src/kept-sources.ts).
 */
const CASES = [
  {
    kind: "docx",
    create: "Dokument",
    made: () => withLinkedSheet("docx", "https://quelle.example/a.xlsx"),
    at: { x: 260, y: 250 },
    trace: 'ProgID="Excel.Sheet.12"',
  },
  {
    kind: "docx",
    create: "Tabelle",
    made: () => withLinkedSheet("docx", "https://quelle.example/a.xlsx"),
    at: { x: 260, y: 250 },
    trace: 'progId="Excel.Sheet.12"',
  },
  {
    kind: "pptx",
    create: "Präsentation",
    made: () => withLinkedMedia("video", "https://quelle.example/film.mp4"),
    at: { x: 330, y: 130 },
    trace: 'Target="film.mp4"',
  },
] as const;

const NAMES = { Dokument: "document", Tabelle: "workbook", Präsentation: "presentation" };

for (const { kind, create, made, at, trace } of CASES)
  test(`something linked and pasted from a .${kind} leaves no mark in another ${NAMES[create]}`, async ({
    page,
    context,
  }, testInfo) => {
    await allowClipboard(context);
    await openMade(page, testInfo, `quelle.${kind}`, await made());
    await frame(page).click({ position: at });
    await page.keyboard.press("Control+c");
    await page.screenshot({ path: testInfo.outputPath("kopiert.png") });
    await page.getByRole("button", { name: "Zurück" }).click();
    await createFile(page, create, "Zweites");
    await expectEditorReady(page, collectErrors(page));
    await paste(page, { x: 640, y: 300 });
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
    const parts = await savedParts(page);
    const text = Object.entries(parts)
      .filter(([name]) => /\.(xml|rels)$/.test(name))
      .map(([, bytes]) => strFromU8(bytes))
      .join("\n");
    expect(text).toContain(trace);
    expect(text).not.toContain("schreibzeug-");
    expect(text).not.toContain("quelle.example");
    expect(missingIn(parts)).toEqual([]);
  });

/** Die Verweise auf den Film, und ob sie nach außen zeigen. */
const filmsIn = (parts: Parts) =>
  Object.entries(parts)
    .filter(([name]) => name.endsWith(".rels"))
    .flatMap(([, bytes]) =>
      [...strFromU8(bytes).matchAll(/<Relationship\s[^>]*\/(video|media)"[^>]*>/g)].map(([relation]) => ({
        target: /\sTarget="([^"]*)"/.exec(relation)?.[1],
        isOutside: relation.includes('TargetMode="External"'),
      })),
    );

test("a linked film copied in its presentation keeps the address both times", async ({
  page,
  context,
}, testInfo) => {
  await allowClipboard(context);
  const target = "https://quelle.example/ordner/film.mp4";
  await openMade(page, testInfo, "kopie.pptx", await withLinkedMedia("video", target));
  await frame(page).click({ position: { x: 330, y: 130 } });
  await page.keyboard.press("Control+c");
  await paste(page, { x: 640, y: 400 });
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  const films = filmsIn(await savedParts(page));
  expect(films.length).toBeGreaterThan(1);
  expect(films).toEqual(films.map(() => ({ target, isOutside: true })));
  await page.reload();
  await expectEditorReady(page, collectErrors(page));
});

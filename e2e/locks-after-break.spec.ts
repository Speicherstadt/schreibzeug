import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { pdfTool } from "./clipboard";
import { canUndo } from "./comments-together";
import { cuttableConnection } from "./connection";
import { engineFrame } from "./engine-failure";
import { click, pagePoint } from "./pdf-page";
import { vortrag } from "./slide-list";
import { test } from "./test";
import { blankForm } from "./text-box-form";
import { holdMessages, openAs } from "./typing-together";

/**
 * Was jemand anderes sperrt, bleibt nach einem kurzen Abriss gesperrt, solange er es hält, und ist frei, wenn er es
 * inzwischen nicht mehr hält (packages/editor-core/src/freed-locks.ts); Tabellen in undo-locked-cell.spec.ts.
 */

type Shape = { x: number; y: number; extX: number };
type Paragraph = { Get_CompiledPr2(): { ParaPr: { Jc: number } } };
type Box = { IsFreeText(): boolean; GetRect(): number[] };
type Engine = {
  CoAuthoringApi: { _CoAuthoringApi: { _locks: Record<string, { state: number }> } };
  WordControl: {
    m_oLogicDocument: { Content: Paragraph[]; Slides: { cSld: { spTree: Shape[] } }[] };
    m_oDrawingDocument: {
      ConvertCoordsToCursorWR(x: number, y: number, slide: number): { X: number; Y: number };
    };
  };
  getPDFDoc(): { annots: Box[] };
};
type EngineWindow = { editor: Engine };

/** Wie viele Sperren anderer die Engine kennt (common/docscoapi.js `_onGetLock`, 3: von jemand anderem). */
const foreignLocks = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { CoAuthoringApi } = (window as unknown as EngineWindow).editor;
    return Object.values(CoAuthoringApi._CoAuthoringApi._locks).filter(({ state }) => state === 3).length;
  });

/** Der Absatz am Ende: seine Ausrichtung. Tippen allein fragt zu zweit nach keiner Sperre. */
const alignment = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { m_oLogicDocument } = (window as unknown as EngineWindow).editor.WordControl;
    return m_oLogicDocument.Content.at(-1)?.Get_CompiledPr2().ParaPr.Jc;
  });
const align = (button: string) => async (page: Page) => {
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+End");
  await page.getByRole("button", { name: button, exact: true }).click();
};

/** Der Titel der ersten Folie. */
const titlePlace = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { WordControl } = (window as unknown as EngineWindow).editor;
    const title = WordControl.m_oLogicDocument.Slides[0]?.cSld.spTree[0] as Shape;
    const edge = WordControl.m_oDrawingDocument.ConvertCoordsToCursorWR(title.x + title.extX / 2, title.y, 0);
    return { at: [title.x, title.y], edge: { x: edge.X, y: edge.Y } };
  });
const nudgeTitle = (key: string) => async (page: Page) => {
  await page.keyboard.press("Escape");
  await page.getByTestId("engine-frame").click({ position: (await titlePlace(page)).edge });
  await page.keyboard.press(key);
};

const boxPlace = async (page: Page) =>
  (await engineFrame(page)).evaluate(() =>
    (window as unknown as EngineWindow).editor
      .getPDFDoc()
      .annots.find((annot) => annot.IsFreeText())
      ?.GetRect()
      .map(Math.round),
  );
const dragBox = (dx: number, dy: number) => async (page: Page) => {
  const [left = 0, top = 0, right = 0, bottom = 0] = (await boxPlace(page)) ?? [];
  const { x, y } = await pagePoint(page, (left + right) / 2, 842 - (top + bottom) / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
};
const addBox = async (anna: Page, ben: Page) => {
  await anna.bringToFront();
  await pdfTool(anna, "Textfeld").click();
  await anna.keyboard.type("Ort", { delay: 150 });
  await click(anna, [560, 690]);
  await expect.poll(() => boxPlace(ben)).toEqual(await boxPlace(anna));
};

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

type Kind = {
  thing: string;
  file: string;
  path: (testInfo: TestInfo) => Promise<string>;
  prepare?: (anna: Page, ben: Page) => Promise<void>;
  /** Was Ben und was Anna daran ändert. */
  bens: (page: Page) => Promise<void>;
  annas: (page: Page) => Promise<void>;
  stateOf: (page: Page) => Promise<unknown>;
};
const KINDS: Kind[] = [
  {
    thing: "a paragraph",
    file: "hello.docx",
    path: async () => helloDocx,
    bens: align("Zentriert"),
    annas: align("Rechtsbündig"),
    stateOf: alignment,
  },
  {
    thing: "a shape on a slide",
    file: "vortrag.pptx",
    path: async () => vortrag,
    bens: nudgeTitle("ArrowDown"),
    annas: nudgeTitle("ArrowRight"),
    stateOf: async (page: Page) => (await titlePlace(page)).at,
  },
  {
    thing: "a text box in a PDF",
    file: "formular.pdf",
    path: (testInfo: TestInfo) => blankForm(testInfo, "name"),
    prepare: addBox,
    bens: dragBox(0, 60),
    annas: dragBox(40, 0),
    stateOf: boxPlace,
  },
];

for (const { thing, file, path, prepare, bens, annas, stateOf } of KINDS) {
  test(`${thing} someone holds stays theirs after a break, and is free once they have gone during one`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const connection = await cuttableConnection(anna);
    await openOwnFolder(anna, testInfo);
    await upload(anna, await path(testInfo), file);
    await openDocument(anna, file, collectErrors(anna));
    const lines: Awaited<ReturnType<typeof holdMessages>>[] = [];
    const ben = await openAs(browser, anna.url(), testInfo, async (page) => {
      lines.push(await holdMessages(page));
    });
    await prepare?.(anna, ben);
    await canUndo(anna);
    await canUndo(ben);
    const before = await stateOf(anna);

    // Ben ändert etwas, und solange er nicht speichern kann, hält er die Sperre.
    lines[0]?.hold("sent isSaveLock");
    await ben.bringToFront();
    await bens(ben);
    await expect.poll(() => stateOf(ben)).not.toEqual(before);
    await expect.poll(() => foreignLocks(anna)).toBeGreaterThan(0);

    await anna.bringToFront();
    await connection.cut();
    await connection.restore();
    await annas(anna);
    await anna.waitForTimeout(1_000);
    expect(await stateOf(anna)).toEqual(before);

    await connection.cut();
    await ben.context().close();
    await connection.restore();
    await annas(anna);
    await expect.poll(() => stateOf(anna)).not.toEqual(before);
  });
}

import { describe, expect, it } from "vitest";
import { clipboardOf } from "../src/view";

/**
 * Die Zwischenablage der Engine, so weit sie hier zählt (sdkjs v9.3.10, common/clipboard_base.js): `Copy_New`
 * schreibt, verwirft die Antwort des Browsers und löscht sofort; ohne `navigator.clipboard` löscht `Button_Cut`
 * auch dann, wenn `execCommand` ablehnt. In der Tabelle zählt beim Löschen `bCut` (cell/view/WorksheetView.js
 * isNeedSelectionCut).
 */
const setup = ({ write, execCommand = true }: { write?: () => Promise<void>; execCommand?: boolean }) => {
  const deleted: { bCut: boolean }[] = [];
  const engine = { canUseNewCopy: true, bCut: false };
  const events = new EventTarget();
  const clipboard = write && { write: (_items: ClipboardItem[]) => write() };
  const api = {
    asc_SelectionCut: () => {
      deleted.push({ bCut: engine.bCut });
    },
  };
  const take = (isCut: boolean) => {
    engine.bCut = isCut;
    if (clipboard) clipboard.write([]).then(undefined, () => {});
    if (isCut) api.asc_SelectionCut();
    engine.bCut = false;
    return clipboard ? true : execCommand;
  };
  const run = clipboardOf(
    {
      focus: () => {},
      navigator: { clipboard },
      AscCommon: { g_clipboardBase: engine },
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
    } as Parameters<typeof clipboardOf>[0],
    { copy: () => take(false), cut: () => take(true), paste: () => false },
    api,
  );
  return { run, deleted, press: () => events.dispatchEvent(new Event("keydown")) };
};

const refuse = () => Promise.reject(new DOMException("", "NotAllowedError"));

describe("cutting from a menu", () => {
  it("deletes only once the browser took the content, as the engine would", async () => {
    const { run, deleted } = setup({ write: () => Promise.resolve() });
    const answer = run("cut");
    expect(deleted).toEqual([]);
    expect(await answer).toBe(true);
    expect(deleted).toEqual([{ bCut: true }]);
  });

  it("deletes nothing when the browser refuses, and says so", async () => {
    const { run, deleted } = setup({ write: refuse });
    expect(await run("cut")).toBe(false);
    expect(await run("copy")).toBe(false);
    expect(deleted).toEqual([]);
  });

  it("deletes nothing when execCommand refuses", async () => {
    const refused = setup({ execCommand: false });
    expect(await refused.run("cut")).toBe(false);
    expect(refused.deleted).toEqual([]);
    const accepted = setup({ execCommand: true });
    expect(await accepted.run("cut")).toBe(true);
    expect(accepted.deleted).toEqual([{ bCut: true }]);
  });

  it("leaves the content when someone went on typing before the browser answered", async () => {
    const { run, deleted, press } = setup({ write: () => Promise.resolve() });
    const answer = run("cut");
    press();
    expect(await answer).toBe(true);
    expect(deleted).toEqual([]);
  });
});

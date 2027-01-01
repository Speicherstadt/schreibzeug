import type { SheetCommands, SheetOutcome, SheetTab } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SheetTabs, useSheetChanges } from "./sheet-tabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
const notify = vi.fn();
let root: Root;

/** Jeder Befehl wartet, bis der Test ihn mit `answer` beantwortet. */
const waitingCommands = () => {
  const asked: { name: string; signal: AbortSignal | undefined; resolve: (outcome: SheetOutcome) => void }[] =
    [];
  const ask = (name: string, signal?: AbortSignal) =>
    new Promise<SheetOutcome>((resolve) => asked.push({ name, signal, resolve }));
  const commands: SheetCommands = {
    show: () => {},
    add: () => ask("add"),
    rename: (id, name, signal) => ask(`${id}: ${name}`, signal),
    remove: () => ask("remove"),
  };
  const answer = (outcome: SheetOutcome) => act(async () => asked.at(-1)?.resolve(outcome));
  return { asked, commands, answer };
};

const Page = ({ commands, sheets }: { commands: SheetCommands; sheets: SheetTab[] }) => {
  const changes = useSheetChanges(commands, notify);
  return <SheetTabs state={{ sheets, activeSheet: 0 }} changes={changes} readOnly={false} />;
};
const show = async (commands: SheetCommands, name = "Preise") =>
  act(async () => root.render(<Page commands={commands} sheets={[{ id: "1", name, hidden: false }]} />));

const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll("button")].find(
    (each) => each.textContent === name || each.getAttribute("aria-label") === name,
  );
const click = (name: string, within?: ParentNode) => act(async () => button(name, within)?.click());
const dialog = () => document.querySelector("dialog[open]");
const field = () => dialog()?.querySelector("input");
const type = (value: string) =>
  act(async () => {
    const input = field();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
const menuItem = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (item) => item.textContent === name,
  );
const openRename = () =>
  act(async () => {
    const tab = document.querySelector('[role="tab"]');
    tab?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });

beforeEach(() => {
  notify.mockClear();
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("keeps the dialog and the name typed when the sheets stay locked, and closes it once it worked", async () => {
  const { commands, answer } = waitingCommands();
  await show(commands);
  await openRename();
  await type("Ausgaben");
  await click("Umbenennen", dialog() ?? undefined);
  expect(button("Umbenennen", dialog() ?? undefined)?.getAttribute("aria-disabled")).toBe("true");
  await answer("locked");
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/^Nicht umbenannt: /);
  // Am Namen liegt es nicht (DESIGN.md, „Ein Feld ist nur ungültig“).
  expect(field()?.getAttribute("aria-invalid")).toBe("false");
  expect(field()?.value).toBe("Ausgaben");
  await click("Umbenennen", dialog() ?? undefined);
  await answer("done");
  expect(dialog()).toBeNull();
});

it("renames the sheet it was opened for, and only says so once that is gone", async () => {
  const { asked, commands } = waitingCommands();
  const sheet = (id: string) => ({ id, name: `Blatt ${id}`, hidden: false });
  const showSheets = (ids: string[]) =>
    act(async () => root.render(<Page commands={commands} sheets={ids.map(sheet)} />));
  await showSheets(["1", "2"]);
  await openRename();
  await type("Ausgaben");
  // Jemand anderes fügt ein Blatt davor ein, und gezeigt wird dieses.
  await showSheets(["3", "1", "2"]);
  expect(field()?.value).toBe("Ausgaben");
  await click("Umbenennen", dialog() ?? undefined);
  expect(asked.map(({ name }) => name)).toEqual(["1: Ausgaben"]);
  await showSheets(["3", "2"]);
  expect(asked[0]?.signal?.aborted).toBe(true);
  expect(field()).toBeNull();
  // Der Fokus ist auf der Meldung, nicht auf dem Knopf: Weitertippen schlösse sie sonst ungelesen.
  expect(document.activeElement?.textContent).toBe(
    "Nicht umbenannt: Dieses Blatt wurde inzwischen gelöscht.",
  );
  await click("Schließen", dialog() ?? undefined);
  expect(dialog()).toBeNull();
});

it("keeps the name typed when the other person renames the same sheet", async () => {
  const { commands } = waitingCommands();
  await show(commands);
  await openRename();
  await type("Ausgaben");
  await show(commands, "Kosten");
  expect(field()?.value).toBe("Ausgaben");
});

it.each([
  ["cancels", () => click("Abbrechen", dialog() ?? undefined)],
  ["types another name", () => type("Einnahmen")],
])("gives up waiting when the person %s", async (_what, giveUp) => {
  const { asked, commands } = waitingCommands();
  await show(commands);
  await openRename();
  await type("Ausgaben");
  await click("Umbenennen", dialog() ?? undefined);
  expect(asked[0]?.signal?.aborted).toBe(false);
  await giveUp();
  expect(asked[0]?.signal?.aborted).toBe(true);
});

it("adds one sheet however often the button is pressed while it waits, and says when it did not work", async () => {
  const { asked, commands, answer } = waitingCommands();
  await show(commands);
  await click("Blatt hinzufügen");
  await click("Blatt hinzufügen");
  expect(asked).toHaveLength(1);
  await answer("locked");
  expect(notify).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^Kein Blatt hinzugefügt/));
  await click("Blatt hinzufügen");
  expect(asked).toHaveLength(2);
});

// Kommt das neue Blatt, zeigt die Engine es, und der Dialog gälte diesem; was darin getippt ist, wäre weg.
it("opens no dialog for the name while a new sheet waits", async () => {
  const { commands, answer } = waitingCommands();
  await show(commands);
  await click("Blatt hinzufügen");
  await openRename();
  expect(dialog()).toBeNull();
  await click("Blatt bearbeiten");
  expect(menuItem("Umbenennen")?.disabled).toBe(true);
  await answer("done");
  await openRename();
  expect(dialog()).not.toBeNull();
});

it("says nothing about a name the person has changed since", async () => {
  const { commands, answer } = waitingCommands();
  await show(commands);
  await openRename();
  await type("Ausgaben");
  await click("Umbenennen", dialog() ?? undefined);
  await type("Einnahmen");
  await answer("locked");
  expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
});

it("marks the field when the name is the reason", async () => {
  const { commands, answer } = waitingCommands();
  await show(commands);
  await openRename();
  await click("Umbenennen", dialog() ?? undefined);
  await answer("invalid");
  expect(field()?.getAttribute("aria-invalid")).toBe("true");
  expect(field()?.getAttribute("aria-describedby")).toBe(dialog()?.querySelector('[role="alert"]')?.id);
});

it("says that it waits, in the dialog and under the sheet, once it takes a moment", async () => {
  vi.useFakeTimers();
  const { commands, answer } = waitingCommands();
  const said = (within: ParentNode | null) => within?.querySelector('[role="status"]')?.textContent;
  await show(commands);
  await click("Blatt hinzufügen");
  expect(said(host)).toBe("");
  await act(async () => vi.advanceTimersByTime(700));
  expect(said(host)).toBe("Wartet auf andere …");
  await answer("done");
  expect(said(host)).toBe("");
  await openRename();
  await click("Umbenennen", dialog() ?? undefined);
  await act(async () => vi.advanceTimersByTime(700));
  expect(said(dialog())).toBe("Wartet auf andere …");
  vi.useRealTimers();
});

it.each([
  ["locked", /^Blatt nicht gelöscht/, undefined],
  ["invalid", undefined, /Das letzte Blatt/],
  ["protected", undefined, /geschützt/],
] as const)("says why a sheet was not deleted (%s)", async (outcome, notice, problem) => {
  const { commands, answer } = waitingCommands();
  await show(commands);
  await click("Blatt bearbeiten");
  await act(async () => menuItem("Löschen")?.click());
  await answer(outcome);
  if (notice) expect(notify).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(notice));
  else expect(notify).not.toHaveBeenCalled();
  if (problem) expect(dialog()?.textContent).toMatch(problem);
  else expect(dialog()).toBeNull();
});

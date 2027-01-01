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
    rename: (name, signal) => ask(name, signal),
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
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/^Nicht umbenannt: Jemand anderes/);
  expect(field()?.value).toBe("Ausgaben");
  await click("Umbenennen", dialog() ?? undefined);
  await answer("done");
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

it.each([
  ["locked", /^Blatt nicht gelöscht/, undefined],
  ["invalid", undefined, /Das letzte Blatt/],
  ["protected", undefined, /geschützt/],
] as const)("says why a sheet was not deleted (%s)", async (outcome, notice, problem) => {
  const { commands, answer } = waitingCommands();
  await show(commands);
  await click("Blatt bearbeiten");
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((item) => item.textContent === "Löschen")
      ?.click(),
  );
  await answer(outcome);
  if (notice) expect(notify).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(notice));
  else expect(notify).not.toHaveBeenCalled();
  if (problem) expect(dialog()?.textContent).toMatch(problem);
  else expect(dialog()).toBeNull();
});

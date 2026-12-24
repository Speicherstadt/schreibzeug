import type { SearchCommands, SearchState } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchBar } from "./search-bar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TYPING_PAUSE_MS = 300;
const idle: SearchState = { current: 0, total: 0, replaced: null };

const host = document.createElement("div");
let root: Root;

const commands = () =>
  ({
    find: vi.fn(() => 1),
    replace: vi.fn(() => true),
    replaceAll: vi.fn(),
    end: vi.fn(),
  }) satisfies SearchCommands;

const show = (search: SearchCommands, onClose = () => {}) =>
  act(async () =>
    root.render(
      <SearchBar
        search={search}
        state={idle}
        mode="replace"
        request={1}
        canReplace
        onModeChange={() => {}}
        onClose={onClose}
      />,
    ),
  );

const field = (label: string) =>
  host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) as HTMLInputElement;
const button = (label: string) => {
  const found = [...host.querySelectorAll("button")].find(
    (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label,
  );
  return found as HTMLButtonElement;
};

/** Types like a person: React only notices a value set through the native setter. */
const type = (label: string, value: string) =>
  act(async () => {
    const input = field(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const click = (label: string) =>
  act(async () => {
    button(label).click();
  });
const press = (label: string, key: string, shiftKey = false) =>
  act(async () => {
    field(label).dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true }));
  });
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("SearchBar waiting search", () => {
  it("searches 300 ms after typing, and again after typing on", async () => {
    const search = commands();
    await show(search);
    await type("Suchen", "Schreibzeug");
    await wait(TYPING_PAUSE_MS - 1);
    expect(search.find).not.toHaveBeenCalled();
    await wait(1);
    expect(search.find).toHaveBeenCalledTimes(1);
    expect(search.find).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Schreibzeug" }), true);

    await type("Suchen", "Schreibzeugs");
    await wait(TYPING_PAUSE_MS);
    expect(search.find).toHaveBeenCalledTimes(2);
    expect(search.find).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Schreibzeugs" }), true);
  });

  // The sheet replaces nothing ("0 ersetzt") unless a search has run, so Replace All searches first too.
  it("searches first when Replace All comes right after typing, then does not search again", async () => {
    const search = commands();
    await show(search);
    await type("Suchen", "Schreibzeug");
    await type("Ersetzen durch", "Ordner");
    await click("Alle ersetzen");
    expect(search.replaceAll).toHaveBeenCalledWith(
      expect.objectContaining({ text: "Schreibzeug" }),
      "Ordner",
    );
    expect(search.find).toHaveBeenCalledTimes(1);
    expect(search.find.mock.invocationCallOrder[0]).toBeLessThan(
      search.replaceAll.mock.invocationCallOrder[0] ?? 0,
    );
    await wait(TYPING_PAUSE_MS * 2);
    expect(search.find).toHaveBeenCalledTimes(1);
  });

  it("searches first when Replace comes right after typing, then does not jump on", async () => {
    const search = commands();
    await show(search);
    await type("Suchen", "Schreibzeug");
    await click("Ersetzen");
    expect(search.find).toHaveBeenCalledTimes(1);
    expect(search.replace).toHaveBeenCalledTimes(1);
    expect(search.find.mock.invocationCallOrder[0]).toBeLessThan(
      search.replace.mock.invocationCallOrder[0] ?? 0,
    );
    await wait(TYPING_PAUSE_MS * 2);
    expect(search.find).toHaveBeenCalledTimes(1);
  });

  it("replaces without searching again when no search is waiting", async () => {
    const search = commands();
    await show(search);
    await type("Suchen", "Schreibzeug");
    await wait(TYPING_PAUSE_MS);
    await click("Ersetzen");
    expect(search.find).toHaveBeenCalledTimes(1);
    expect(search.replace).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Enter", () => press("Suchen", "Enter"), true],
    ["Shift+Enter", () => press("Suchen", "Enter", true), false],
    ["the next arrow", () => click("Nächster Treffer"), true],
    ["the previous arrow", () => click("Vorheriger Treffer"), false],
  ])(
    "goes one match with %s right after typing and does not jump a second time",
    async (_name, go, forward) => {
      const search = commands();
      await show(search);
      await type("Suchen", "Schreibzeug");
      await go();
      expect(search.find).toHaveBeenCalledTimes(1);
      expect(search.find).toHaveBeenCalledWith(expect.objectContaining({ text: "Schreibzeug" }), forward);
      await wait(TYPING_PAUSE_MS * 2);
      expect(search.find).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["Suchen", "Ersetzen durch"])(
    "still ends the search when Enter in “%s” follows clearing the search, so the marks go away",
    async (label) => {
      const search = commands();
      await show(search);
      await type("Suchen", "Schreibzeug");
      await wait(TYPING_PAUSE_MS);
      search.end.mockClear();
      await type("Suchen", "");
      await press(label, "Enter");
      await wait(TYPING_PAUSE_MS);
      expect(search.end).toHaveBeenCalledTimes(1);
    },
  );

  it("searches after typing on once Replace All has run", async () => {
    const search = commands();
    await show(search);
    await type("Suchen", "Schreibzeug");
    await click("Alle ersetzen");
    await type("Suchen", "Ordner");
    await wait(TYPING_PAUSE_MS);
    expect(search.find).toHaveBeenCalledTimes(2);
    expect(search.find).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Ordner" }), true);
  });

  it("ends the search when the bar closes, with no search left waiting", async () => {
    const search = commands();
    await show(search);
    await type("Suchen", "Schreibzeug");
    await act(async () => root.render(null));
    expect(search.end).toHaveBeenCalled();
    await wait(TYPING_PAUSE_MS * 2);
    expect(search.find).not.toHaveBeenCalled();
  });
});

import type { Participant } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DocumentFocusProvider, useDocumentFocus } from "../ui/return-focus";
import { circlesFor, Participants } from "./participants";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const Editor = ({ people, focusDocument }: { people: Participant[]; focusDocument: () => void }) => {
  useDocumentFocus(focusDocument);
  return <Participants people={people} />;
};

describe("circlesFor", () => {
  it("zeigt alle, solange die Plätze reichen", () => {
    expect(circlesFor(1, 4)).toEqual({ shown: 1, more: 0 });
    expect(circlesFor(4, 4)).toEqual({ shown: 4, more: 0 });
  });

  it("sagt ab einer Person mehr auf dem letzten Platz, wie viele noch da sind", () => {
    // Fünf Personen: drei Kreise und „+2“ auf den vier Plätzen.
    expect(circlesFor(5, 4)).toEqual({ shown: 3, more: 2 });
    expect(circlesFor(9, 4)).toEqual({ shown: 3, more: 6 });
  });

  it("zeigt auf den zwei Plätzen am Handy einen Kreis und den Rest", () => {
    expect(circlesFor(2, 2)).toEqual({ shown: 2, more: 0 });
    expect(circlesFor(3, 2)).toEqual({ shown: 1, more: 2 });
  });
});

describe("Participants", () => {
  const host = document.createElement("div");
  const rendered: { root?: Root } = {};
  const show = (people: Participant[]) =>
    act(async () => rendered.root?.render(<Participants people={people} />));
  const button = () => host.querySelector("button");
  const ben: Participant = { id: "ben", name: "Ben Krämer", color: "#00303f", viewer: false };

  beforeEach(() => {
    document.body.append(host);
    rendered.root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => rendered.root?.unmount());
    host.remove();
  });

  it("zeigt nichts, solange niemand sonst da ist", async () => {
    await show([]);
    expect(host.innerHTML).toBe("");
  });

  it("nennt jemanden ohne Namen „Gast“, wie das Schild am Cursor", async () => {
    for (const name of ["", "   "]) {
      await show([{ ...ben, name }]);
      expect(button()?.textContent).toBe("In der Datei: GastG");
    }
  });

  it("bleibt zu, wenn nach dem Letzten wieder jemand kommt", async () => {
    await show([ben]);
    await act(async () => button()?.click());
    expect(host.querySelectorAll("li")).toHaveLength(1);
    await show([]);
    await show([ben]);
    expect(button()?.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelectorAll("li")).toHaveLength(0);
  });

  it("gibt den Fokus ins Dokument, wenn der Knopf mit ihm verschwindet", async () => {
    const field = document.body.appendChild(document.createElement("textarea"));
    const focusDocument = () => field.focus();
    const open = (people: Participant[]) =>
      act(async () =>
        rendered.root?.render(
          <DocumentFocusProvider>
            <Editor people={people} focusDocument={focusDocument} />
          </DocumentFocusProvider>,
        ),
      );
    await open([ben]);
    button()?.focus();
    // Ein anderer Name ändert am Fokus nichts.
    await open([{ ...ben, name: "Ben K." }]);
    await act(async () => new Promise((resolve) => setTimeout(resolve)));
    expect(document.activeElement).toBe(button());
    await open([]);
    await act(async () => new Promise((resolve) => setTimeout(resolve)));
    expect(document.activeElement).toBe(field);
    // Hatte der Knopf ihn nicht, bleibt er, wo er ist.
    field.blur();
    await open([ben]);
    await open([]);
    await act(async () => new Promise((resolve) => setTimeout(resolve)));
    expect(document.activeElement).toBe(document.body);
    field.remove();
  });
});

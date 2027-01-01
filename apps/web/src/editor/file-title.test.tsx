import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InputError } from "../api/input-error";
import { rememberLost } from "../api/lost";
import { FileTitle } from "./file-title";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** Der Titel mit seiner Meldung, wie in editor-header.tsx; jede Umbenennung wartet, bis der Test sie beantwortet. */
const Header = ({ name, onRename }: { name: string; onRename: (name: string) => Promise<unknown> }) => {
  const [failure, setFailure] = useState<InputError | null>(null);
  return (
    <>
      <FileTitle name={name} onRename={onRename} onError={setFailure} error={failure} errorId="e" />
      {failure && <p role="alert">{failure.message}</p>}
    </>
  );
};
const show = async () => {
  const sent: {
    name: string;
    fail: () => Promise<void>;
    lose: () => Promise<void>;
    ok: () => Promise<void>;
  }[] = [];
  const onRename = (name: string) =>
    new Promise((resolve, reject) => {
      const fail = () => act(async () => reject(new TypeError("Failed to fetch")));
      const lose = () =>
        act(async () => {
          const failure = new TypeError("Failed to fetch");
          rememberLost(failure, true);
          reject(failure);
        });
      sent.push({ name, fail, lose, ok: () => act(async () => resolve(undefined)) });
    });
  const named = (name: string) => act(async () => root.render(<Header name={name} onRename={onRename} />));
  await named("hello.docx");
  return { sent, named };
};
const field = () => host.querySelector("input") as HTMLInputElement;
const alertText = () => host.querySelector('[role="alert"]')?.textContent;
const type = (value: string) =>
  act(async () => {
    field().focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const leave = () => act(async () => field().blur());
const pressEscape = () =>
  act(async () => {
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
/** Ins Feld und wieder hinaus, ohne zu tippen. */
const passThrough = async () => {
  await act(async () => field().focus());
  await leave();
};
const names = (sent: readonly { name: string }[]) => sent.map(({ name }) => name);

describe("FileTitle", () => {
  it("takes the message back once the server shows the name that seemed to have failed", async () => {
    const { sent, named } = await show();
    await type("Angebot 2026");
    await leave();
    await sent[0]?.fail();
    expect(alertText()).toBe("Nicht umbenannt: Der Server ist nicht erreichbar.");
    // Nur die Antwort ging verloren: Mit dem nächsten Laden kommt der neue Name vom Server.
    await named("Angebot 2026.docx");
    expect(field().value).toBe("Angebot 2026");
    expect(alertText()).toBeUndefined();
  });

  it("does not call a name not stored that an earlier try has stored", async () => {
    const { sent, named } = await show();
    await type("Angebot 2026");
    await leave();
    // Noch einmal ins Feld und wieder hinaus, bevor die Antwort da ist.
    await act(async () => field().focus());
    await leave();
    expect(sent).toHaveLength(2);
    await named("Angebot 2026.docx");
    await sent[1]?.fail();
    expect(alertText()).toBeUndefined();
  });

  it("keeps the message while another name than the one in the field is stored", async () => {
    const { sent, named } = await show();
    await type("Angebot 2026");
    await leave();
    await sent[0]?.fail();
    await named("Von Ben umbenannt.docx");
    expect(field().value).toBe("Angebot 2026");
    expect(alertText()).toBe("Nicht umbenannt: Der Server ist nicht erreichbar.");
  });

  it("takes the message back when the field follows a name given elsewhere", async () => {
    const { sent, named } = await show();
    await type("Angebot 2026");
    await leave();
    await sent[0]?.fail();
    await type("hello");
    await named("Von Ben.docx");
    expect(field().value).toBe("Von Ben");
    expect(alertText()).toBeUndefined();
  });
  it("takes the message back when the field is left empty or with the stored name", async () => {
    for (const value of ["", "   ", "hello "]) {
      const { sent } = await show();
      await type("Angebot 2026");
      await leave();
      await sent[0]?.fail();
      expect(alertText()).toBeDefined();
      await type(value);
      await leave();
      expect(field().value).toBe("hello");
      expect(alertText()).toBeUndefined();
    }
  });

  it("is left at once with Escape, so that no key typed right after it gets into the name", async () => {
    const { sent } = await show();
    await type("Angebot 2026");
    await act(async () => {
      field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      // Noch vor dem nächsten Bild: Die nächste Taste käme sonst hier an und benennte die Datei um.
      expect(document.activeElement).not.toBe(field());
    });
    expect(field().value).toBe("hello");
    expect(sent).toHaveLength(0);
  });

  it("sends the old name again while it is open whether another one holds", async () => {
    // Noch unterwegs; gespeichert, aber ohne neue Liste; Antwort verloren.
    for (const answer of [null, "ok", "lose"] as const) {
      const { sent } = await show();
      await type("Neu");
      await leave();
      if (answer) await sent[0]?.[answer]();
      await type("hello");
      await leave();
      expect(names(sent)).toEqual(["Neu.docx", "hello.docx"]);
      await sent[1]?.ok();
      // Jetzt gilt der alte Name: Wer nur ins Feld geht, ändert nichts.
      await type("hello ");
      await leave();
      expect(sent).toHaveLength(2);
    }
  });

  it("sends nothing on leaving a field in which no one typed, also after a lost answer", async () => {
    const { sent } = await show();
    await type("Neu");
    await leave();
    await sent[0]?.lose();
    await type("");
    await leave();
    expect(field().value).toBe("hello");
    await passThrough();
    expect(names(sent)).toEqual(["Neu.docx"]);
  });

  it("sends nothing after Escape when the answer is lost only then", async () => {
    const { sent } = await show();
    await type("Neu");
    await leave();
    await act(async () => field().focus());
    await pressEscape();
    await sent[0]?.lose();
    await passThrough();
    expect(names(sent)).toEqual(["Neu.docx"]);
  });
});

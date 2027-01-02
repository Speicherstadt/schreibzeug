import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ownFailure } from "../api/client";
import { m } from "../paraglide/messages";
import { buttonClass } from "../ui/button";
import { ConflictDialog } from "./conflict-dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;
let failCopy: (message: string) => void;
let reopen: () => void;
let load: ReturnType<typeof Promise.withResolvers<() => void>>;
let shown: number;

const Page = () => {
  const [open, setOpen] = useState(true);
  reopen = () => setOpen(true);
  return (
    <ConflictDialog
      open={open}
      onReload={() => {
        load = Promise.withResolvers();
        return load.promise;
      }}
      onSaveCopy={() =>
        new Promise((_, reject) => {
          failCopy = (message) => reject(ownFailure(message));
        })
      }
      onClose={() => setOpen(false)}
    />
  );
};

const dialog = () => document.querySelector("dialog");
const message = () => dialog()?.querySelector("[role=alert]")?.textContent;
const saveCopy = () => act(async () => dialog()?.querySelector("button")?.click());
const reload = () => act(async () => dialog()?.querySelectorAll("button")[1]?.click());
// Wie Escape im Browser: Der Dialog geht zu und meldet es.
const close = () => act(async () => dialog()?.close());

beforeEach(async () => {
  shown = 0;
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Page />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("shows a copy that failed after closing the next time, and only once", async () => {
  await saveCopy();
  await close();
  await act(async () => failCopy("Gestört."));
  expect(dialog()?.open).toBe(false);

  await act(async () => reopen());
  expect(message()).toBe("Gestört.");
  await close();
  await act(async () => reopen());
  expect(message()).toBeUndefined();
});

it("keeps a failure that arrives between the click beside the dialog and its close event", async () => {
  await saveCopy();
  // Der Klick daneben schließt; der Browser meldet das Schließen erst danach.
  await act(async () => dialog()?.click());
  await act(async () => failCopy("Gestört."));
  await act(async () => dialog()?.dispatchEvent(new Event("close")));

  await act(async () => reopen());
  expect(message()).toBe("Gestört.");
});

it("says that the copy is being made for as long as its buttons do nothing", async () => {
  const label = () => dialog()?.querySelector("button")?.textContent;
  expect(label()).toBe(m.conflict_dialog_save_copy());
  await saveCopy();
  await close();
  await act(async () => reopen());
  expect(label()).toMatch(/^(Wird erstellt …|Creating…)$/);
  await act(async () => failCopy("Gestört."));
  expect(label()).toBe(m.conflict_dialog_save_copy());
});

it("highlights the answer that loses nothing", () => {
  const main = [...(dialog()?.querySelectorAll("button") ?? [])].filter((button) =>
    button.className.includes(buttonClass("primary")),
  );
  expect(main.map((button) => button.textContent)).toEqual([m.conflict_dialog_save_copy()]);
});

const arrive = (to = load) =>
  act(async () =>
    to.resolve(() => {
      shown += 1;
    }),
  );

it("shows the new version only once it is loaded, and a refusal by the server instead", async () => {
  const loading = () => dialog()?.querySelector("p[role=status]")?.textContent;
  expect(loading()).toBe("");
  await reload();
  expect(loading()).toBe(m.page_states_loading());
  expect(shown).toBe(0);
  await act(async () => load.reject(ownFailure("Gestört.")));
  expect(message()).toBe(m.conflict_dialog_not_loaded({ reason: "Gestört." }));
  expect(loading()).toBe("");
  expect(shown).toBe(0);

  await reload();
  expect(message()).toBeUndefined();
  await arrive();
  expect(shown).toBe(1);
});

it("keeps the text when the question was closed while the new version loaded", async () => {
  await reload();
  const first = load;
  await close();
  await act(async () => reopen());
  await arrive(first);
  expect(shown).toBe(0);

  await reload();
  const second = load;
  await close();
  await act(async () => second.reject(ownFailure("Gestört.")));
  await act(async () => reopen());
  expect(message()).toBeUndefined();
});

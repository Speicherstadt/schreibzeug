import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rememberPerson } from "../lib/last-person";
import { m } from "../paraglide/messages";
import { keepMissed, missedOf, takeMissed } from "./missed-failures";
import { startUploads } from "./uploads";
import { UploadsHold } from "./uploads-hold";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desktop = window as { schreibzeugDesktop?: unknown; schreibzeugMayClose?: () => unknown };
const failure = { look: "error", text: "Nicht hochgeladen: eins.txt: Gestört." } as const;
let root: Root;
let run: ReturnType<typeof startUploads>;

const start = () =>
  act(async () => {
    run = startUploads("anna", null, 1);
  });
const ask = async () => {
  // Ohne Antwort schließt das Fenster (asking.rs).
  const answer = desktop.schreibzeugMayClose?.() ?? true;
  await act(async () => {});
  return answer;
};
const dialog = () => document.querySelector("dialog[open]");
const click = (name: string) =>
  act(async () =>
    [...document.querySelectorAll("button")].find(({ textContent }) => textContent === name)?.click(),
  );
const warns = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

/** Die Desktop-App schließt Fenster, ohne `beforeunload` zu fragen: Dafür fragt sie vorher die Seite. */
beforeEach(async () => {
  desktop.schreibzeugDesktop = true;
  rememberPerson("anna");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<UploadsHold />));
  await start();
});
afterEach(async () => {
  await act(async () => {
    run.end();
    takeMissed("anna");
  });
  await act(async () => root.unmount());
  document.body.replaceChildren();
  delete desktop.schreibzeugDesktop;
  vi.restoreAllMocks();
});

it("asks in the desktop app, and again after “Bleiben”", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(50_000);
  expect(await ask()).toBe("asking");
  expect(dialog()?.textContent).toContain(m.uploads_hold_text());
  await click(m.leave_dialog_stay());
  expect(dialog()).toBeNull();
  expect(await ask()).toBe("stays");
  now.mockReturnValue(55_000);
  expect(await ask()).toBe("asking");
});

it("really stops when the person leaves, however long the window still takes", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(50_000);
  await ask();
  await click(m.uploads_hold_leave());
  expect(run.signal.aborted).toBe(true);
  expect(warns()).toBe(false);
  now.mockReturnValue(90_000);
  expect(await ask()).toBe(true);
});

it("lets the window close once everything has arrived, and does not come back with the next upload", async () => {
  await ask();
  await act(async () => run.end());
  expect(dialog()).toBeNull();
  await start();
  expect(dialog()).toBeNull();
  await act(async () => run.end());
  expect(await ask()).toBe(true);
});

it("says what failed while it asked, and leaves it to the next list after “Bleiben”", async () => {
  await ask();
  await act(async () => {
    keepMissed("anna", failure);
    run.end();
  });
  expect(dialog()?.textContent).toContain(failure.text);
  expect(await ask()).toBe("asking");
  await click(m.leave_dialog_stay());
  expect(missedOf("anna")).toEqual([failure]);
});

it("lets a screen reader hear that the open question has become another one", async () => {
  await ask();
  const text = document.getElementById(dialog()?.getAttribute("aria-describedby") ?? "");
  expect(text?.textContent).toBe(m.uploads_hold_text());
  await act(async () => {
    keepMissed("anna", failure);
    run.end();
  });
  expect(text?.isConnected).toBe(true);
  expect(text?.textContent).toBe(failure.text);
  expect(text?.getAttribute("aria-live")).toBe("polite");
});

it("asks again for a failure that was already waiting when the person stopped the upload", async () => {
  await act(async () => keepMissed("anna", failure));
  await ask();
  expect(dialog()?.textContent).toContain(m.uploads_hold_text());
  await click(m.uploads_hold_leave());
  await act(async () => run.end());
  expect(await ask()).toBe("asking");
  expect(dialog()?.textContent).toContain(failure.text);
});

it("asks for a failure nobody has read yet, but tells nobody else of it", async () => {
  await act(async () => {
    run.end();
    keepMissed("ben", failure);
  });
  expect(await ask()).toBe(true);
  await act(async () => keepMissed("anna", failure));
  expect(await ask()).toBe("asking");
  await click(m.uploads_hold_leave());
  expect(await ask()).toBe(true);
});

it("tells the end of the app about “Bleiben”, too, even if everything has arrived since", async () => {
  await ask();
  await click(m.leave_dialog_stay());
  await act(async () => run.end());
  expect(await ask()).toBe("stays");
});

it("names a failure that comes while the dialog already shows another", async () => {
  await act(async () => {
    run.end();
    keepMissed("anna", failure);
  });
  for (const _ of [1, 2, 3]) await ask();
  const second = { look: "error", text: "Nicht verschoben: „Zwei“: Gestört." } as const;
  await act(async () => keepMissed("anna", second));
  expect(dialog()?.textContent).toContain(failure.text);
  expect(dialog()?.textContent).toContain(second.text);
});

it("asks nobody after the person has signed out", async () => {
  await act(async () => {
    run.end();
    keepMissed("anna", failure);
    rememberPerson(null);
  });
  expect(await ask()).toBe(true);
});

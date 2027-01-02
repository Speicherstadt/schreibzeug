import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { m } from "../paraglide/messages";
import { keepUploadFailure, startUploads } from "./uploads";
import { UploadsHold } from "./uploads-hold";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desktop = window as { schreibzeugDesktop?: unknown; schreibzeugMayClose?: () => unknown };
let root: Root;
let finishOne: () => void;

const ask = async () => {
  const answer = desktop.schreibzeugMayClose?.() ?? true;
  await act(async () => {});
  return answer;
};
const dialog = () => document.querySelector("dialog[open]");
const click = (name: string) =>
  act(async () =>
    [...document.querySelectorAll("button")].find(({ textContent }) => textContent === name)?.click(),
  );

/** Die Desktop-App schließt Fenster, ohne `beforeunload` zu fragen: Dafür fragt sie vorher die Seite. */
beforeEach(async () => {
  desktop.schreibzeugDesktop = true;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<UploadsHold />));
  await act(async () => {
    finishOne = startUploads({ userId: "anna", folderId: null }, 1);
  });
});
afterEach(async () => {
  await act(async () => finishOne());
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

it("lets the window close when the person wants it, or once everything has arrived", async () => {
  await ask();
  await click(m.uploads_hold_leave());
  expect(await ask()).toBe(true);

  await act(async () => finishOne());
  await act(async () => {
    finishOne = startUploads({ userId: "anna", folderId: null }, 1);
  });
  expect(await ask()).toBe("asking");
  await act(async () => finishOne());
  expect(dialog()).toBeNull();
  expect(await ask()).toBe(true);
});

it("keeps the window open when the rest failed while it asked, so that the message is seen", async () => {
  vi.spyOn(performance, "now").mockReturnValue(50_000);
  expect(await ask()).toBe("asking");
  await act(async () => {
    keepUploadFailure({ userId: "anna", folderId: null }, "eins.txt", "Gestört.");
    finishOne();
  });
  expect(dialog()).toBeNull();
  expect(await ask()).toBe("stays");
});

it("asks again when the window stayed open after “Trotzdem schließen”", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(50_000);
  const warns = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  await ask();
  await click(m.uploads_hold_leave());
  expect(await ask()).toBe(true);
  expect(warns()).toBe(false);
  now.mockReturnValue(55_000);
  expect(warns()).toBe(true);
  expect(await ask()).toBe("asking");
});

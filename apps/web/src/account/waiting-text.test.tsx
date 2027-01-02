import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { textDrafts } from "../lib/text-drafts";
import { WaitingText } from "./waiting-text";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desktop = window as { schreibzeugDesktop?: unknown; schreibzeugMayClose?: () => unknown };
const keep = (fileId = "notiz", name = "Notiz.txt") =>
  textDrafts.keep({
    text: "nur hier",
    form: { encoding: "utf-8", bom: false, lineEnding: "lf" },
    bases: ["alt"],
    userId: "anna",
    fileId,
    name,
  });

let root: Root;
const ask = async () => {
  const answer = desktop.schreibzeugMayClose?.();
  await act(async () => {});
  return answer;
};
const dialog = () => document.querySelector("dialog[open]");
const click = (name: string) =>
  act(async () =>
    [...document.querySelectorAll("button")].find(({ textContent }) => textContent === name)?.click(),
  );
/** Ob der Browser vor dem Schließen des Tabs fragt. */
const warns = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

/** Text, der auf die Anmeldung wartet, hält das Fenster auf jeder Seite (#762). */
describe("Text, der auf die Anmeldung wartet", () => {
  beforeEach(async () => {
    desktop.schreibzeugDesktop = true;
    // happy-dom kennt `window.stop` nicht.
    vi.stubGlobal("stop", vi.fn());
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(<WaitingText />));
  });
  afterEach(async () => {
    await act(async () => textDrafts.forget());
    await act(async () => root.unmount());
    document.body.replaceChildren();
    delete desktop.schreibzeugDesktop;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("hält nichts auf, solange keiner wartet", () => {
    expect(desktop.schreibzeugMayClose).toBeUndefined();
    expect(warns()).toBe(false);
  });

  it("fragt in der Desktop-App und nennt die Datei; „Bleiben“ gilt für alle, die gerade fragen", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(50_000);
    await act(async () => keep());
    expect(warns()).toBe(true);
    expect(dialog()).toBeNull();
    expect(await ask()).toBe("asking");
    expect(dialog()?.textContent).toContain("„Notiz.txt“");
    await click("Bleiben");
    expect(dialog()).toBeNull();
    expect(await ask()).toBe("stays");
    expect(await ask()).toBe("stays");
    now.mockReturnValue(55_000);
    expect(await ask()).toBe("asking");
    expect(textDrafts.isWaiting()).toBe(true);
  });

  it("gibt das Fenster mit „Ohne Speichern schließen“ sofort frei", async () => {
    await act(async () => keep());
    await ask();
    await click("Ohne Speichern schließen");
    expect(dialog()).toBeNull();
    expect(desktop.schreibzeugMayClose).toBeUndefined();
    expect(warns()).toBe(false);
  });

  it("nennt keine Datei, wenn mehrere warten", async () => {
    await act(async () => keep());
    await act(async () => keep("plan", "Plan.md"));
    await ask();
    expect(dialog()?.textContent).toContain("Dein ungespeicherter Text wartet in diesem Fenster");
  });

  it("fragt nicht mehr, sobald die geöffnete Datei ihn übernommen hat", async () => {
    await act(async () => keep());
    await act(async () => textDrafts.drop("notiz"));
    expect(desktop.schreibzeugMayClose).toBeUndefined();
    expect(warns()).toBe(false);
  });

  it("fragt auch, solange der Weg zum anderen Dienst noch nicht offen ist (#762)", async () => {
    await act(async () => keep());
    await act(async () => void textDrafts.across(async () => () => {}));
    expect(warns()).toBe(false);
    expect(await ask()).toBe("asking");
    expect(dialog()?.textContent).toContain("„Notiz.txt“");
    await click("Ohne Speichern schließen");
    expect(desktop.schreibzeugMayClose).toBeUndefined();
    expect(sessionStorage.length).toBe(0);
  });

  it.each(["Bleiben", "Ohne Speichern schließen"])(
    "lässt die Seite nach „%s“ erst gehen, wenn die App die Antwort hat (#762)",
    async (answer) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      await act(async () => keep());
      const go = vi.fn();
      const way = Promise.withResolvers<() => void>();
      await act(async () => void textDrafts.across(() => way.promise));
      expect(await ask()).toBe("asking");
      way.resolve(go);
      await click(answer);
      // Von einer Seite, die geht, bekäme die App unter Linux keine Antwort mehr und schlösse das Fenster.
      expect(await ask()).toBe(answer === "Bleiben" ? "stays" : undefined);
      expect(go).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(go).toHaveBeenCalledTimes(1);
    },
  );

  it("hält die Seite weiter auf, wenn das Fenster gleich nach „Bleiben“ wieder fragt (#762)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const now = vi.spyOn(performance, "now").mockReturnValue(50_000);
    await act(async () => keep());
    const go = vi.fn();
    const way = Promise.withResolvers<() => void>();
    await act(async () => void textDrafts.across(() => way.promise));
    expect(await ask()).toBe("asking");
    way.resolve(go);
    await click("Bleiben");
    now.mockReturnValue(51_001);
    expect(await ask()).toBe("asking");
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(go).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
  });

  it("überlässt es im Browser dem Browser", async () => {
    delete desktop.schreibzeugDesktop;
    await act(async () => keep());
    expect(desktop.schreibzeugMayClose).toBeUndefined();
    expect(warns()).toBe(true);
  });
});

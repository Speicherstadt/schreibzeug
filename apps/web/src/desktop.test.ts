import { afterEach, describe, expect, it } from "vitest";
import { answerMayClose, desktopCommandUrl, inDesktopApp, type MayClose } from "./desktop";

const marked = window as { schreibzeugDesktop?: unknown };

describe("the desktop app's commands", () => {
  afterEach(() => {
    delete marked.schreibzeugDesktop;
  });

  it("are only offered in the desktop app's window", () => {
    expect(inDesktopApp()).toBe(false);
    marked.schreibzeugDesktop = true;
    expect(inDesktopApp()).toBe(true);
  });

  it("go to the address the app catches (lib.rs desktop_action)", () => {
    expect(desktopCommandUrl("choose-folder")).toBe("https://desktop.schreibzeug.invalid/choose-folder");
  });
});

describe("the app's question whether the window may close", () => {
  const page = window as { schreibzeugMayClose?: () => MayClose };

  it("is answered by everything that holds the window, one after the other, and by nothing once they stop", () => {
    const answers: { editor: MayClose; text: MayClose } = { editor: false, text: "asking" };
    const stopText = answerMayClose(() => answers.text);
    const stopEditor = answerMayClose(() => answers.editor);
    expect(page.schreibzeugMayClose?.()).not.toBe(true);
    answers.editor = true;
    expect(page.schreibzeugMayClose?.()).toBe("asking");
    answers.text = true;
    expect(page.schreibzeugMayClose?.()).toBe(true);
    answers.text = "asking";
    stopEditor();
    expect(page.schreibzeugMayClose?.()).toBe("asking");
    stopText();
    expect(page.schreibzeugMayClose).toBeUndefined();
  });
});

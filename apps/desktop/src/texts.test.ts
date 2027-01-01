import { describe, expect, it } from "vitest";
import startPageHtml from "../index.html?raw";
import { applyTexts, localeOf, TEXTS } from "./texts";

/** index.html as the webview gets it; without its stylesheet and script, which happy-dom would fetch. */
const startPage = () =>
  new DOMParser().parseFromString(
    startPageHtml.replace(/<link[^>]*>|<script[^>]*><\/script>/g, ""),
    "text/html",
  );

const visibleText = (page: Document) => page.querySelector("main")?.textContent?.replace(/\s+/g, " ").trim();

describe("the start page's language", () => {
  it("is German when the system prefers German", () => {
    expect(localeOf(["de-DE", "en-US"])).toBe("de");
    expect(localeOf(["de"])).toBe("de");
    expect(localeOf(["fr-FR", "de-AT", "en"])).toBe("de");
  });

  it("is English otherwise", () => {
    expect(localeOf(["en-US", "de-DE"])).toBe("en");
    // Chromium's language under LANG=C.UTF-8, as in the AppImage catalog's test.
    expect(localeOf(["en-US"])).toBe("en");
    expect(localeOf(["fr-FR"])).toBe("en");
    expect(localeOf([])).toBe("en");
  });
});

describe("the start page's texts", () => {
  it("are English in the page itself, before the script runs", () => {
    const page = startPage();
    expect(page.documentElement.lang).toBe("en");
    expect(visibleText(page)).toBe(
      "Schreibzeug On this computer The files in the folder , without a server. Open Change folder… " +
        "With a Schreibzeug server Server address Connect",
    );
    expect(page.getElementById("recent")?.getAttribute("aria-label")).toBe("Recently connected");
  });

  it("are German for a German system", () => {
    const page = startPage();
    expect(applyTexts(page, TEXTS.de)).toEqual([]);
    expect(visibleText(page)).toBe(
      "Schreibzeug Auf diesem Computer Die Dateien im Ordner , ohne Server. Öffnen Ordner ändern … " +
        "Mit einem Schreibzeug-Server Adresse des Servers Verbinden",
    );
    expect(page.getElementById("recent")?.getAttribute("aria-label")).toBe("Zuletzt verbunden");
  });

  it("match what the page says in English", () => {
    const page = startPage();
    const before = page.documentElement.outerHTML;
    expect(applyTexts(page, TEXTS.en)).toEqual([]);
    expect(page.documentElement.outerHTML).toBe(before);
  });

  it("say the errors in both languages", () => {
    expect(TEXTS.de.noServer("https://a.example")).toBe("Unter https://a.example antwortet kein Server.");
    expect(TEXTS.en.noServer("https://a.example")).toBe("No server answers at https://a.example.");
    expect(TEXTS.en.localFailed("gone")).toBe("The files on this computer cannot be opened: gone");
    expect(TEXTS.en.notAnAddress).toBe("That is not a web address.");
    expect(TEXTS.en.documents).toBe("Documents");
  });
});

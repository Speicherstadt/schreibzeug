import type { Page } from "@playwright/test";

/** The slide the engine's show is on (slide/Drawing/Transitions.js CDemonstrationManager); tests only. */
export const shownSlide = async (page: Page): Promise<number | null> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    const engine = (
      window as unknown as {
        editor?: { WordControl: { DemonstrationManager: { Mode: boolean; SlideNum: number } } };
      }
    ).editor;
    const show = engine?.WordControl.DemonstrationManager;
    return show?.Mode ? show.SlideNum : null;
  });
};

/** Ein Browser, der kein Vollbild gibt: Die Vorführung füllt dann die Fläche des Editors. */
export const refuseFullScreen = (page: Page) =>
  page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError("Fullscreen refused."));
  });

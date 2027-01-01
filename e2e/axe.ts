import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** WCAG 2.2 AA, soweit axe-core es prüfen kann (docs/internals/accessibility-internals.md, „How it is checked“). */
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Laufende Übergänge und Animationen: axe misst sonst einen Zwischenstand,
 * etwa Suchtreffer, die nach dem Laden aufblenden (files/search-page.tsx). Endlose (der Kreisel beim
 * Laden) zählen nicht.
 */
const runningAnimations = (page: Page) =>
  page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity,
        ).length,
  );

/** Was axe auf der fertig dargestellten Seite beanstandet, je Regel mit den Elementen; mit `include` nur darin. */
export const violations = async (page: Page, include?: string): Promise<string[]> => {
  // Nach einem Wechsel des Farbschemas beginnt der Übergang erst mit dem nächsten Bild.
  await page.evaluate(
    () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
  );
  await expect.poll(() => runningAnimations(page), "animations have ended").toBe(0);
  const builder = new AxeBuilder({ page }).withTags(WCAG);
  const { violations } = await (include ? builder.include(include) : builder).analyze();
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`);
};

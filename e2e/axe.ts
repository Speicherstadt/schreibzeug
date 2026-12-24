import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** WCAG 2.2 AA, soweit axe-core es prüfen kann (docs/accessibility.md, „How it is checked“). */
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Ein modaler Dialog liegt im Top-Layer, die Deckkraft seiner Vorfahren gilt für ihn nicht (CSS
 * Positioned Layout 4, „Top Layer“). axe rechnet sie trotzdem ein: Unter den Knöpfen einer Zeile
 * (files/node-table.tsx) misst es ihn beim Ausblenden zu blass und danach gar nicht mehr, weil es bei
 * `opacity: 0` alles darin für unsichtbar hält (axe.js `calculateBlendedForegroundColor`, `opacityHidden`).
 */
const AS_DISPLAYED = ":has(dialog:modal) { opacity: 1 !important; transition: none !important; }";

/**
 * Laufende Übergänge und Animationen: Auch außerhalb von Dialogen misst axe sonst einen Zwischenstand,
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
  const style = await page.addStyleTag({ content: AS_DISPLAYED });
  await expect.poll(() => runningAnimations(page), "animations have ended").toBe(0);
  const builder = new AxeBuilder({ page }).withTags(WCAG);
  const { violations } = await (include ? builder.include(include) : builder).analyze();
  await style.evaluate((element) => (element as Element).remove());
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`);
};

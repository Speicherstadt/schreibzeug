import { test as base } from "@playwright/test";

/**
 * `test` für Specs, die selbst Fenster öffnen, etwa für eine zweite Person (app.ts `openAs`): Am Ende jedes
 * Tests schließt es sie, auch nach einem Fehlschlag, dessen Trace und Bilder dabei erhalten bleiben.
 * Playwright schließt nur das Fenster von `page`. Was `browser.newContext()` öffnet, bliebe mit dem Editor
 * darin offen, bis der Arbeiter endet, und Playwright zeichnete es bei jedem weiteren Test wieder mit auf.
 */
export const test = base.extend<{ closeOwnWindows: undefined }>({
  closeOwnWindows: [
    async ({ browser }, use) => {
      await use(undefined);
      await Promise.all(browser.contexts().map((context) => context.close()));
    },
    { auto: true },
  ],
});

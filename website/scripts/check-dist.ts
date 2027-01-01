/**
 * Checks the built website; what is checked is in @speicherstadt/docs/check: links and anchors, the data for search
 * engines, noindex only on 404, Markdown left as text, the date under every page, no fonts from elsewhere. Here are the
 * rules only Schreibzeug has.
 */
import { join } from "node:path";
import { runCheck } from "@speicherstadt/docs/check";
import { LANGUAGES, SITE } from "../src/site.ts";

await runCheck(join(import.meta.dirname, "../dist"), {
  site: SITE,
  languages: Object.keys(LANGUAGES),
  picturesPerLanguage: true,
  // .github/workflows/docs.yml adds the demo only after the build
  later: ["/demo/"],
  everywhere: ["teufel-it.de/de/impressum/", "speicherstadt.org/datenschutz/"],
  required: [
    ["index.html", "application/ld+json"],
    // The German pages (docs/de/)
    ["de/index.html", "application/ld+json"],
    ["de/overview.html", `hreflang="en" href="${SITE}/overview.html"`],
    ["de/hosted.html", `hreflang="en" href="${SITE}/hosted.html"`],
    // Former addresses keep working (src/pages/)
    ["de/entdecken.html", 'url=./"'],
    ["de/installation.html", `rel="canonical" href="${SITE}/installation.html"`],
    ["entdecken.html", 'url=./"'],
    ["engine.html", "docs/internals/engine.md"],
  ],
});

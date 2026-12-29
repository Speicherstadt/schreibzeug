// docs/ as a website at https://schreibzeug.app/; most of it comes from @speicherstadt/docs (Speicherstadt/bausteine).
// .github/workflows/docs.yml publishes it and adds the demo under /demo/.
import { docsConfig } from "@speicherstadt/docs";
import { defineConfig } from "astro/config";
import { version } from "../package.json";
import { footer } from "./src/footer.ts";
import { movedAnchors } from "./src/moved-anchors.ts";
import { nav } from "./src/nav.ts";
import { DESCRIPTION, LANGUAGES, REPO, SITE, structuredData } from "./src/site.ts";
import { symbols } from "./src/symbols.ts";

export default defineConfig(
  docsConfig({
    site: SITE,
    title: "Schreibzeug",
    description: DESCRIPTION,
    languages: LANGUAGES,
    // The indigo of the website as it was (the app itself is black and white), also on the main button; as text 6.9:1
    // on white, 8.4:1 on the dark background
    accent: { light: "#4051b5", dark: "#94a3f7", button: true },
    version,
    repo: REPO,
    nav,
    movedAnchors,
    footer,
    symbols,
    files: ["screenshots/**/*.png"],
    previewImage: { en: "screenshots/editor-light.png", de: "screenshots/de/editor-light.png" },
    structuredData,
    starlight: { logo: { src: "../apps/web/public/favicon.svg" } },
  }),
);

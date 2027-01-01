/** What several files of the website need: address, repository, languages, description. */
import { createRoutes } from "@speicherstadt/docs";

export const SITE = "https://schreibzeug.app";
export const REPO = "https://github.com/Speicherstadt/schreibzeug";
export const DESCRIPTION =
  "Schreibzeug, the self-hosted open-source office: edit Word, Excel, PowerPoint and PDF files together in the browser or as a desktop app, without a document server. An alternative to Microsoft 365 and Google Docs on your own server.";
const DESCRIPTION_DE =
  "Schreibzeug, das selbst gehostete Open-Source-Office: Word, Excel, PowerPoint und PDF gemeinsam im Browser oder als Desktop-App bearbeiten, ohne Document Server. Eine Alternative zu Microsoft 365 und Google Docs auf dem eigenen Server.";

export const LANGUAGES = { en: "English", de: "Deutsch" };
export const routes = createRoutes({ site: SITE, languages: Object.keys(LANGUAGES) });

const application = (lang: "en" | "de") => ({
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Schreibzeug",
  url: routes.address("index", lang),
  description: lang === "de" ? DESCRIPTION_DE : DESCRIPTION,
  inLanguage: lang,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Linux, Docker, Windows, macOS",
  isAccessibleForFree: true,
  license: "https://www.gnu.org/licenses/agpl-3.0.html",
  installUrl: `${SITE}/installation.html`,
  offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
  sameAs: [REPO],
});

/** Search engines read the start page as a free business application (schema.org) */
export const structuredData = { en: application("en"), de: application("de") };

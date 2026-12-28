/** What several files of the website need: address, repository, language, description. */

export const SITE = "https://schreibzeug.app";
export const REPO = "https://github.com/Speicherstadt/schreibzeug";
export const DESCRIPTION =
  "Schreibzeug, the self-hosted open-source office: edit Word, Excel, PowerPoint and PDF files together in the browser or as a desktop app, without a document server. An alternative to Microsoft 365 and Google Docs on your own server.";
export const LANGUAGES = { en: "English" };

/** Search engines read the start page as a free business application (schema.org) */
export const structuredData = {
  en: {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Schreibzeug",
    url: `${SITE}/`,
    description: DESCRIPTION,
    inLanguage: "en",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Linux, Docker, Windows, macOS",
    isAccessibleForFree: true,
    license: "https://www.gnu.org/licenses/agpl-3.0.html",
    installUrl: `${SITE}/installation.html`,
    offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
    sameAs: [REPO],
  },
};

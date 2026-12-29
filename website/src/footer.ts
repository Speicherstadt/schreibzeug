import type { Footer } from "@speicherstadt/docs";

export const footer: Footer = {
  claim: {
    en: "The self-hosted, open-source office.",
    de: "Das selbst gehostete Open-Source-Office.",
  },
  columns: [],
  legal: {
    text: {
      en: "License AGPL-3.0 · © Tristan Teufel and contributors",
      de: "Lizenz AGPL-3.0 · © Tristan Teufel und Mitwirkende",
    },
    links: [
      {
        label: "Impressum",
        href: "https://teufel-it.de/de/impressum/",
      },
      { label: "Datenschutz", href: "https://speicherstadt.org/datenschutz/" },
    ],
    note: {
      en: "Schreibzeug builds on the open-source engine Euro-Office and is not affiliated with Euro-Office, ONLYOFFICE, Microsoft or Google.",
      de: "Schreibzeug baut auf der Open-Source-Engine Euro-Office auf und steht in keiner Verbindung zu Euro-Office, ONLYOFFICE, Microsoft oder Google.",
    },
  },
};

import type { Nav } from "@speicherstadt/docs";

/**
 * The sidebar: file without .md, then its English name (also the title of a page without its own `title:`) and its
 * German one. A new page in docs/ is added here.
 */
export const nav: Nav = [
  ["index", "Start", "Start"],
  ["overview", "Documentation", "Dokumentation"],
  ["hosted", "Hosted or with a partner", "Gehostet oder mit Partner"],
  {
    label: ["Editing", "Bearbeiten"],
    items: [
      ["editors", "Documents, sheets, slides", "Dokumente, Tabellen, Folien"],
      ["pdf", "PDFs", "PDFs"],
      ["text", "Markdown and text files", "Markdown- und Textdateien"],
      ["e-invoice", "E-invoices", "E-Rechnungen"],
    ],
  },
  {
    label: ["Files and teamwork", "Dateien und Team"],
    items: [
      ["files", "Files and versions", "Dateien und Versionen"],
      ["collaboration", "Working together", "Zusammenarbeiten"],
      ["mcp", "AI assistants (MCP)", "KI-Assistenten (MCP)"],
      ["accessibility", "Accessibility", "Barrierefreiheit"],
    ],
  },
  {
    label: ["Running it", "Betrieb"],
    items: [
      ["installation", "Installation", "Installation"],
      ["backups", "Backups and updates", "Sicherungen und Updates"],
      ["server-setup", "Proxy and certificate", "Proxy und Zertifikat"],
      ["accounts", "Accounts and sharing", "Konten und Freigaben"],
      ["kontext", "Sign-in with Kontext", "Anmeldung mit Kontext"],
      ["desktop", "Desktop app", "Desktop-App"],
      ["troubleshooting", "Troubleshooting", "Fehlersuche"],
    ],
  },
  {
    label: ["Development", "Entwicklung"],
    items: [
      ["architecture", "Architecture", "Architektur"],
      ["files-api", "Files API", "Dateien-API"],
      ["development", "Development", "Entwicklung"],
      ["mitwirken", "Contributing", "Mitwirken"],
    ],
  },
];

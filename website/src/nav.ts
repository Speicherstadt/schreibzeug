import type { Nav } from "@speicherstadt/docs";

/**
 * The sidebar: file without .md, then its name, also the title of a page without its own `title:`. A new page in docs/
 * is added here.
 */
export const nav: Nav = [
  ["index", "Start"],
  ["overview", "Documentation"],
  ["hosted", "Hosted or with a partner"],
  {
    label: "Using it",
    items: [
      ["files", "Files and versions"],
      ["collaboration", "Working together"],
      ["pdf", "PDFs"],
      ["text", "Markdown and text files"],
      ["e-invoice", "E-invoices"],
      ["mcp", "AI assistants (MCP)"],
      ["accessibility", "Accessibility"],
    ],
  },
  {
    label: "Running it",
    items: [
      ["installation", "Installation"],
      ["backups", "Backups and updates"],
      ["server-setup", "Proxy and certificate"],
      ["accounts", "Accounts and sharing"],
      ["kontext", "Sign-in with Kontext"],
      ["desktop", "Desktop app"],
      ["troubleshooting", "Troubleshooting"],
    ],
  },
  {
    label: "Development",
    items: [
      ["architecture", "Architecture"],
      ["development", "Development"],
      ["mitwirken", "Contributing"],
    ],
  },
  {
    label: "Inside: the engine",
    collapsed: true,
    items: [
      ["engine", "Loading and saving"],
      ["engine-interface", "Commands and input"],
      ["engine-documents", "Text documents"],
      ["engine-images", "Images"],
      ["engine-sheets", "Sheets and slides"],
    ],
  },
  {
    label: "Inside: together and PDF",
    collapsed: true,
    items: [
      ["collaboration-protocol", "Relay protocol"],
      ["collaboration-editing", "Editing together"],
      ["collaboration-saving", "Saving and reconnecting"],
      ["pdf-editor", "PDF editor"],
      ["pdf-signatures", "PDF signatures"],
      ["pdf-together", "PDF together"],
    ],
  },
  {
    label: "Inside: server",
    collapsed: true,
    items: [
      ["files-internals", "Files and versions"],
      ["files-api", "Files API"],
      ["accounts-internals", "Accounts"],
      ["mcp-internals", "MCP server"],
      ["kontext-internals", "Kontext"],
    ],
  },
  {
    label: "Inside: editors and apps",
    collapsed: true,
    items: [
      ["e-invoice-internals", "E-invoice rules"],
      ["text-internals", "Text editor"],
      ["desktop-internals", "Desktop app"],
      ["accessibility-internals", "Accessibility"],
    ],
  },
];

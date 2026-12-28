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
    label: "Editing",
    items: [
      ["editors", "Documents, sheets, slides"],
      ["pdf", "PDFs"],
      ["text", "Markdown and text files"],
      ["e-invoice", "E-invoices"],
    ],
  },
  {
    label: "Files and teamwork",
    items: [
      ["files", "Files and versions"],
      ["collaboration", "Working together"],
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
      ["files-api", "Files API"],
      ["development", "Development"],
      ["mitwirken", "Contributing"],
    ],
  },
];

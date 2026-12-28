import type { Nav } from "@speicherstadt/docs";

/**
 * The sidebar: file without .md, then its name, also the title of a page without its own `title:`. A new page in docs/
 * is added here.
 */
export const nav: Nav = [
  ["index", "Start"],
  ["overview", "Overview"],
  {
    label: "Running it",
    items: [
      ["installation", "Installation"],
      ["accounts", "Accounts and sharing"],
      ["kontext", "Sign-in with Kontext"],
      ["desktop", "Desktop app"],
      ["hosted", "Hosted or with a partner"],
    ],
  },
  {
    label: "Working with it",
    items: [
      ["files", "Files and versions"],
      ["collaboration", "Collaboration"],
      ["pdf", "PDFs"],
      ["text", "Markdown and text files"],
      ["e-invoice", "E-invoices"],
      ["mcp", "MCP server (AI assistants)"],
      ["accessibility", "Accessibility"],
    ],
  },
  {
    label: "Technical",
    items: [
      ["architecture", "Architecture"],
      ["engine", "The engine"],
      ["development", "Development"],
      ["mitwirken", "Contributing"],
    ],
  },
];

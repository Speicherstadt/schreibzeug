import { expect, type Page, type WebSocketRoute } from "@playwright/test";

/** Führt die Verbindung zum Relay durch den Test, der sie trennt und erst auf Wunsch wieder zulässt. */
export const cuttableConnection = async (page: Page) => {
  const links: WebSocketRoute[] = [];
  const network = { up: true };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (!network.up) return void socket.close();
    socket.connectToServer();
    links.push(socket);
  });
  const status = page.getByTestId("editor-status");
  const allow = () => {
    network.up = true;
  };
  /** Die bestehende Verbindung bleibt, nur eine neue kommt nicht zustande. */
  const refuse = () => {
    network.up = false;
  };
  return {
    allow,
    refuse,
    cut: async () => {
      refuse();
      await links.at(-1)?.close();
      await expect(status).toHaveAttribute("data-connected", "false");
    },
    restore: async () => {
      allow();
      await expect(status).toHaveAttribute("data-connected", "true", { timeout: 40_000 });
    },
  };
};

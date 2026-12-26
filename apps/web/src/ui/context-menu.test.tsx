import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ContextMenu } from "./context-menu";
import { DocumentFocusProvider } from "./return-focus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("keeps the browser's menu away from its entries, but not from the page around it", async () => {
  await act(async () =>
    root.render(
      <DocumentFocusProvider>
        <ContextMenu
          at={{ x: 0, y: 0, byKeys: true }}
          label="Kontextmenü"
          groups={[[{ label: "Kopieren", onSelect: () => {} }]]}
          onClose={() => {}}
        />
      </DocumentFocusProvider>,
    ),
  );
  const askedFor = (target: Element) =>
    !target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  // Unter Windows kommt es beim Loslassen der Menütaste, am Eintrag mit dem Fokus.
  expect(askedFor(document.activeElement as Element)).toBe(true);
  expect(document.activeElement?.textContent).toBe("Kopieren");
  expect(askedFor(document.body)).toBe(false);
});

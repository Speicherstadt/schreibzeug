import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { LeftOutText } from "./left-out-text";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("keeps text that did not get into the document until the person closes it, and shows only what is new after that", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = (texts: string[]) => act(async () => root.render(<LeftOutText texts={texts} />));
  await show([]);
  expect(host.textContent).toBe("");
  await show(["eins"]);
  await show(["eins", "zwei"]);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Dieser Text kam nicht ins Dokument");
  expect(host.textContent).toContain("eins\nzwei");
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Hinweis schließen"]')?.click());
  expect(host.textContent).toBe("");
  await show(["eins", "zwei", "drei"]);
  expect(host.textContent).toContain("drei");
  expect(host.textContent).not.toContain("zwei");
  await act(async () => root.unmount());
});

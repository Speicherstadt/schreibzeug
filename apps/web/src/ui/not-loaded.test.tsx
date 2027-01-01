import { onlineManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useNotLoaded } from "./not-loaded";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;
beforeEach(() => {
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  onlineManager.setOnline(true);
});

type Asked = Parameters<typeof useNotLoaded>[0];
const Reason = ({ query, of }: { query: Asked; of: string }) => useNotLoaded(query, undefined, of);
/** Wartet die Abfrage, fehlt das Netz, außer es ist ausdrücklich da. */
const shown = (query: Asked, of = "", online = query.fetchStatus !== "paused") => {
  act(() => {
    onlineManager.setOnline(online);
    root.render(<Reason query={query} of={of} />);
  });
  return host.textContent;
};

const loading: Asked = { data: undefined, error: null, fetchStatus: "fetching" };
const waiting: Asked = { ...loading, fetchStatus: "paused" };
const loaded: Asked = { data: [], error: null, fetchStatus: "idle" };

it("keeps the reason while it asks again, and drops it with the answer", () => {
  expect([loading, waiting, loading, loaded].map((query) => shown(query))).toEqual([
    "",
    "Der Server ist nicht erreichbar.",
    "Der Server ist nicht erreichbar.",
    "",
  ]);
});

it("does not bring an old reason back once there was an answer", () => {
  expect([waiting, loaded, loading].map((query) => shown(query))).toEqual([
    "Der Server ist nicht erreichbar.",
    "",
    "",
  ]);
});

it("does not take the reason along to the next question, such as another search term", () => {
  expect(shown(waiting, "rechnung")).toBe("Der Server ist nicht erreichbar.");
  expect(shown(loading, "angebot")).toBe("");
});

it("does not blame the network while a query only rests in a hidden tab, until the network goes too", () => {
  expect(shown(waiting, "", true)).toBe("");
  act(() => onlineManager.setOnline(false));
  expect(host.textContent).toBe("Der Server ist nicht erreichbar.");
});

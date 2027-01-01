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
afterEach(() => act(() => root.unmount()));

type Asked = Parameters<typeof useNotLoaded>[0];
const Reason = ({ query }: { query: Asked }) => useNotLoaded(query);
const shown = (query: Asked) => {
  act(() => root.render(<Reason query={query} />));
  return host.textContent;
};

const loading: Asked = { data: undefined, error: null, fetchStatus: "fetching" };
const waiting: Asked = { ...loading, fetchStatus: "paused" };
const loaded: Asked = { data: [], error: null, fetchStatus: "idle" };

it("keeps the reason while it asks again, and drops it with the answer", () => {
  expect([loading, waiting, loading, loaded].map(shown)).toEqual([
    "",
    "Der Server ist nicht erreichbar.",
    "Der Server ist nicht erreichbar.",
    "",
  ]);
});

it("does not bring an old reason back for the next question, such as another search term", () => {
  expect([waiting, loaded, loading].map(shown)).toEqual(["Der Server ist nicht erreichbar.", "", ""]);
});

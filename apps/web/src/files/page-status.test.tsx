import { onlineManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageStatus, useListStatus } from "./page-status";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;
let client: QueryClient;
let observer: MutationObserver;
let heard: string[];

/** Eine Liste wie auf den Dateiseiten; `answer` ist, was der Server schickt. */
const List = ({ name, answer }: { name: string; answer: () => Promise<string[]> }) => {
  const list = useQuery({ queryKey: [name], queryFn: answer });
  useListStatus(list, { loading: "Lädt", empty: "Leer" });
  return null;
};

const show = (name: string, answer: () => Promise<string[]>) =>
  act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <PageStatus>
          <List key={name} name={name} answer={answer} />
        </PageStatus>
      </QueryClientProvider>,
    );
  });
const settled = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
const line = () => host.querySelector('[role="status"]');

beforeEach(async () => {
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  heard = [];
  // Was ein Screenreader hört: jeder Text, der in die Zeile kommt.
  observer = new MutationObserver((records) => {
    for (const { target, addedNodes } of records)
      if (target === line()) for (const node of addedNodes) heard.push(node.textContent ?? "");
  });
  observer.observe(host, { childList: true, characterData: true, subtree: true });
});
afterEach(async () => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
  await act(async () => root.unmount());
  observer.disconnect();
  host.remove();
});

const old = { updatedAt: Date.now() - 60_000 };
const said = () => heard.filter((text) => text !== "");

describe("useListStatus", () => {
  it("says that two empty lists after one another are empty, each once", async () => {
    client.setQueryData(["a"], []);
    client.setQueryData(["b"], []);
    await show("a", async () => []);
    await show("b", async () => []);
    await settled();
    expect(said()).toEqual(["Leer", "Leer"]);
  });

  it("clears the line after a few seconds, so that reading the page does not meet the text twice", async () => {
    vi.useFakeTimers();
    client.setQueryData(["a"], []);
    await show("a", async () => []);
    expect(line()?.textContent).toBe("Leer");
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(line()?.textContent).toBe("");
  });

  it("does not call a list empty that the server refused to show again", async () => {
    client.setQueryData(["a"], [], old);
    await show("a", () => Promise.reject(new Error("not_found")));
    await settled();
    expect(client.getQueryState(["a"])?.status).toBe("error");
    expect(said()).toEqual([]);
  });

  it("does not call a list empty while there is no network to ask", async () => {
    onlineManager.setOnline(false);
    client.setQueryData(["a"], [], old);
    await show("a", async () => ["Neu"]);
    await settled();
    expect(client.getQueryState(["a"])?.fetchStatus).toBe("paused");
    expect(said()).toEqual([]);
  });

  it("does not say that a list loads while the page shows why it is not there", async () => {
    onlineManager.setOnline(false);
    await show("a", () => new Promise(() => {}));
    await settled();
    await act(async () => onlineManager.setOnline(true));
    await settled();
    expect(client.getQueryState(["a"])?.fetchStatus).toBe("fetching");
    expect(said()).toEqual([]);
  });

  it.each(["offline", "error"])(
    "calls a list that was filled before empty once the server says so (%s)",
    async (how) => {
      let fails = how === "error";
      onlineManager.setOnline(how !== "offline");
      client.setQueryData(["a"], ["Alt"], old);
      await show("a", () => (fails ? Promise.reject(new Error("x")) : Promise.resolve([])));
      await settled();
      expect(said()).toEqual([]);
      fails = false;
      await act(async () => {
        onlineManager.setOnline(true);
        await client.refetchQueries();
      });
      await settled();
      expect(said()).toEqual(["Leer"]);
    },
  );
});

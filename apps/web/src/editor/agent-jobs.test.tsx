import type { AgentCommand } from "@schreibzeug/files-api";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeJobs } from "./agent-jobs";
import { useAgentConsent } from "./use-agent-consent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Message = (event: { data: string }) => void;
let socket: { onmessage: Message | null };
let root: Root;
let done: string[];
/** Womit der laufende Auftrag endet; ohne Eintrag endet er sofort. */
let running: Promise<void> | undefined;

const execute = async (command: AgentCommand) => {
  if (command.type === "replaceText") done.push(command.replace);
  await running;
  return { ok: true, text: "fertig" };
};

/** Zustimmung und Aufträge eines Tabs, ohne Editor drumherum. */
const Tab = () => {
  const { consent, consentRef, decisions, answer, answered } = useAgentConsent();
  // biome-ignore lint/correctness/useExhaustiveDependencies: eine Verbindung für den ganzen Test
  useEffect(() => {
    let last = Promise.resolve();
    return takeJobs({
      url: "ws://test/agent",
      consent: () => consentRef.current,
      decisions: () => decisions.current,
      answered,
      inTurn: (run) => {
        last = last.then(run);
      },
      execute,
    });
  }, []);
  if (consent !== "asking") return null;
  return (
    <button type="button" onClick={() => answer("allowed")}>
      Erlauben
    </button>
  );
};

const receive = (request: object) =>
  act(async () => void socket.onmessage?.({ data: JSON.stringify(request) }));
const send = (id: string, command: object = { type: "replaceText", search: "Alt", replace: id }) =>
  receive({ type: "job", id, command });
const question = () => document.querySelector("button");
const allow = () => act(async () => question()?.click());

beforeEach(async () => {
  done = [];
  running = undefined;
  vi.stubGlobal(
    "WebSocket",
    class {
      static readonly OPEN = 1;
      readyState = 1;
      onmessage: Message | null = null;
      constructor() {
        socket = this;
      }
      send() {}
      close() {}
    },
  );
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Tab />));
  vi.useFakeTimers();
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("a job whose time ran out while the computer slept", () => {
  // Im Ruhezustand stehen Zeitgeber still, nur die Uhr geht weiter (clock_gettime(2), CLOCK_MONOTONIC).
  const sleep = () => vi.setSystemTime(Date.now() + 3_600_000);

  it("is not done with a late consent, which does not count for the next one either", async () => {
    await send("Eins");
    sleep();
    await allow();
    expect(done).toEqual([]);
    await send("Zwei");
    expect(done).toEqual([]);
    await allow();
    expect(done).toEqual(["Zwei"]);
  });

  it("is not done when a newer job gets the consent", async () => {
    await send("Eins");
    sleep();
    await send("Zwei");
    await allow();
    expect(done).toEqual(["Zwei"]);
  });

  it("is not done when its turn comes", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    running = promise;
    await send("Eins");
    await allow();
    await send("Zwei");
    sleep();
    await act(async () => resolve());
    expect(done).toEqual(["Eins"]);
  });
});

it("keeps a consent when an allowed job is taken back before its turn", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  running = promise;
  await send("Gliederung", { type: "outline" });
  await send("Eins");
  await allow();
  await receive({ type: "withdraw", id: "Eins" });
  await act(async () => resolve());
  await send("Zwei");
  expect(question()).toBeNull();
  expect(done).toEqual(["Zwei"]);
});

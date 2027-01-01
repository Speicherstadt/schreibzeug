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
let replies: unknown[];
/** Womit der laufende Auftrag endet; ohne Eintrag endet er sofort. */
let running: Promise<void> | undefined;
/** So lange rechnet das Skript des nächsten Auftrags am Stück. */
let computing: number;

const execute = async (command: AgentCommand) => {
  vi.advanceTimersByTime(computing);
  computing = 0;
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
    <>
      <button type="button" onClick={() => answer("allowed")}>
        Erlauben
      </button>
      <button type="button" onClick={() => answer("declined")}>
        Ablehnen
      </button>
    </>
  );
};

const receive = (request: object) =>
  act(async () => void socket.onmessage?.({ data: JSON.stringify(request) }));
const send = (id: string, command: object = { type: "replaceText", search: "Alt", replace: id }) =>
  receive({ type: "job", id, command });
const isAsking = () => document.querySelector("button") !== null;
const click = (label: string) =>
  act(async () =>
    [...document.querySelectorAll("button")].find(({ textContent }) => textContent === label)?.click(),
  );
const allow = () => click("Erlauben");

beforeEach(async () => {
  done = [];
  replies = [];
  running = undefined;
  computing = 0;
  vi.stubGlobal(
    "WebSocket",
    class {
      static readonly OPEN = 1;
      readyState = 1;
      onmessage: Message | null = null;
      constructor() {
        socket = this;
      }
      send(text: string) {
        replies.push(JSON.parse(text));
      }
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

  it.each(["Erlauben", "Ablehnen"])(
    "is not done after a late “%s”, which does not count for the next one either",
    async (late) => {
      await send("Eins");
      sleep();
      await click(late);
      expect(isAsking()).toBe(false);
      await send("Zwei");
      expect(isAsking()).toBe(true);
      expect(done).toEqual([]);
      await allow();
      expect(done).toEqual(["Zwei"]);
    },
  );

  it("is answered as soon as the person answers the question", async () => {
    await send("Eins");
    sleep();
    await allow();
    expect(replies).toMatchObject([
      { id: "Eins", ok: false, text: expect.stringContaining("nichts geändert") },
    ]);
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
  await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
  expect(isAsking()).toBe(false);
  expect(done).toEqual(["Zwei"]);
});

// Ein großes PDF braucht auch ohne Fehler länger als die 50 s der anderen Aufträge (#424).
it("answers a PDF that takes 90 seconds with its result, not as still open", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  running = promise;
  await send("PDF", { type: "exportPdf" });
  await allow();
  await act(async () => void (await vi.advanceTimersByTimeAsync(90_000)));
  expect(replies).toEqual([]);
  await act(async () => resolve());
  expect(replies).toMatchObject([{ id: "PDF", ok: true, text: "fertig" }]);
});

// Der Client gibt 60 s nach seiner Anfrage auf, auch wenn das Skript davon 35 s am Stück rechnet (#424).
it("says after 50 seconds that a job is still open, the time its script computed included", async () => {
  await send("Eins", { type: "outline" });
  replies = [];
  running = new Promise(() => {});
  computing = 35_000;
  await send("Zwei", { type: "outline" });
  await act(async () => void (await vi.advanceTimersByTimeAsync(14_000)));
  expect(replies).toEqual([]);
  await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
  expect(replies).toMatchObject([{ id: "Zwei", ok: false }]);
});

// Solange ein Skript rechnet, liest der Tab nichts; die Rücknahme liest er erst nach dessen Ende.
it("does not begin a job whose withdrawal came while the one before it computed", async () => {
  await send("Null");
  await allow();
  const { promise, resolve } = Promise.withResolvers<void>();
  running = promise;
  computing = 500;
  await send("Gliederung", { type: "outline" });
  await send("Eins");
  await act(async () => resolve());
  await receive({ type: "withdraw", id: "Eins" });
  await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
  expect(done).toEqual(["Null"]);
});

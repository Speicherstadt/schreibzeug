import type { PdfEditor } from "@schreibzeug/editor-core";
import type { Signing } from "@schreibzeug/files-api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SignPanel } from "./sign-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ sign: vi.fn() }));
vi.mock("../api/context", () => ({ useFiles: () => ({ signing: api }) }));
// Ohne Zeichenfläche: Hier zählt nur, was die Seite nach dem Senden und dem Schließen sagt.
vi.mock("../editor/signature-dialog", () => ({
  SignatureDialog: ({ open, onClose, onInsert, failure }: Record<string, unknown>) =>
    open ? (
      <div>
        <button type="button" data-testid="send" onClick={() => (onInsert as (s: unknown[]) => void)([])} />
        <button type="button" data-testid="cancel" onClick={onClose as () => void} />
        <p data-testid="failure">{failure as string | null}</p>
      </div>
    ) : null,
}));

const signing: Signing = {
  fileName: "Vertrag.pdf",
  requesterName: "Clara",
  signerName: "Anna Berger",
  fields: [],
  waitingFor: 0,
  hasEmail: false,
  mailed: false,
  logsIp: false,
  expiresAt: "2027-01-24T10:00:00Z",
};

const host = document.createElement("div");
let root: Root;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  api.sign.mockReset();
  act(() => root.unmount());
  host.remove();
});

const click = (selector: string) =>
  act(async () => {
    host.querySelector<HTMLButtonElement>(selector)?.click();
  });

const settled = (check: () => void) => act(async () => vi.waitFor(check));

const openButton = () =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === "Unterschreiben …");

const openDialog = () => act(async () => openButton()?.click());

const refusal = (code: string) =>
  Object.assign(new Error(), { status: 500, error: { kind: "internal", code, message: "" } });

const showPanel = (shown = signing) =>
  act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <SignPanel
          token="t"
          signing={shown}
          editor={{} as PdfEditor}
          onSigned={() => {}}
          onDeclined={() => {}}
        />
      </QueryClientProvider>,
    ),
  );

/** Die Person schickt ihre Unterschrift ab und schließt den Dialog; `refuse` ist die späte Antwort. */
const closeWhileSending = async () => {
  const sending = Promise.withResolvers<never>();
  api.sign.mockReturnValue(sending.promise);
  await showPanel();
  await openDialog();
  await click("[data-testid=send]");
  await settled(() => expect(openButton()?.getAttribute("aria-disabled")).toBe("true"));
  await click("[data-testid=cancel]");
  const refuse = async (code: string) => {
    await act(async () => sending.reject(refusal(code)));
    await settled(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
  };
  return { refuse };
};

const failAfterClosing = async (code: string) => (await closeWhileSending()).refuse(code);

it("speaks to the signer on the page too, when the dialog was closed while sending", async () => {
  await failAfterClosing("signing_certificate_expired");
  // Ohne den Satz zur Zeichnung: Mit dem Fenster ist sie weg.
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    "Unterschreiben geht gerade nicht. Das liegt nicht an dir. Bitte sag der Person Bescheid, die dich darum gebeten hat.",
  );
});

it("opens an empty dialog without the old failure, which speaks of a drawing that is gone", async () => {
  await failAfterClosing("no_timestamp");
  await openDialog();
  expect(host.querySelector("[data-testid=send]")).not.toBeNull();
  expect(host.querySelector("[data-testid=failure]")?.textContent).toBe("");
});

it("stays shut while the signature is on its way, so that no second one is sent, and still says how it ended", async () => {
  const { refuse } = await closeWhileSending();
  await openDialog();
  // Ein `reset()` hier gäbe den Knopf frei, obwohl der Server noch unterschreibt, und die Antwort ginge verloren.
  expect(host.querySelector("[data-testid=send]")).toBeNull();
  expect(openButton()?.getAttribute("aria-disabled")).toBe("true");
  expect(api.sign).toHaveBeenCalledTimes(1);
  await refuse("no_timestamp");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    "Das Unterschreiben hat gerade nicht geklappt. Bitte versuche es gleich noch einmal.",
  );
});

it("says in the dialog that a lost answer leaves it open, and then what the server's refusal means for the signer", async () => {
  await showPanel();
  await openDialog();
  const failure = () => host.querySelector("[data-testid=failure]")?.textContent;
  api.sign.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await click("[data-testid=send]");
  await settled(() =>
    expect(failure()).toBe(
      "Der Server ist nicht erreichbar. Ob unterschrieben wurde, zeigt sich nach dem Neuladen der Seite: Wenn ja, gilt der Link nicht mehr.",
    ),
  );
  api.sign.mockRejectedValueOnce(refusal("signing_certificate_expired"));
  await click("[data-testid=send]");
  await settled(() =>
    expect(failure()).toBe(
      "Unterschreiben geht gerade nicht. Das liegt nicht an dir. Bitte sag der Person Bescheid, die dich darum gebeten hat. Deine Zeichnung bleibt, solange dieses Fenster offen ist; dein Link gilt weiter.",
    ),
  );
});

const notice = () => host.querySelector("[data-testid=signing-stored]");
const details = () => notice()?.querySelector("details");

it("says at a glance what is stored: the email address only where there is one, the IP address only where it is logged", async () => {
  const atAGlance = async (shown: Partial<Signing>) => {
    await showPanel({ ...signing, ...shown });
    expect(details()?.open).toBe(false);
    return notice()?.querySelector(":scope > p")?.textContent;
  };
  const saying = (who: string) =>
    `Als Nachweis speichert der Server ${who}, deine Unterschrift, wann du den Link zum ersten Mal geöffnet hast und ob und wann du unterschreibst oder ablehnst.`;
  expect(await atAGlance({})).toBe(saying("deinen Namen"));
  expect(await atAGlance({ hasEmail: true })).toBe(saying("deinen Namen, deine E-Mail-Adresse"));
  expect(await atAGlance({ logsIp: true })).toBe(saying("deinen Namen, deine IP-Adresse"));
  expect(await atAGlance({ hasEmail: true, logsIp: true })).toBe(
    saying("deinen Namen, deine E-Mail-Adresse, deine IP-Adresse"),
  );
});

it("says in the details what else is stored, who can see it, how long it stays, and what stays longer", async () => {
  await showPanel();
  expect(details()?.querySelector("summary")?.textContent).toBe(
    "Was noch gespeichert wird, wer es sieht und wie lange",
  );
  const text = details()?.textContent;
  // Ohne Namen: Nach einer Übertragung nennt die Seite das neue Konto, gespeichert ist die Angabe zum alten.
  expect(text).toContain("ob das im Browser der Person geschah, die dich damals gebeten hat");
  expect(text).toContain("Das erste Öffnen dort zählt getrennt");
  expect(text).not.toContain(signing.requesterName);
  expect(text).toContain("Nennst du beim Ablehnen einen Grund, wird auch er gespeichert.");
  expect(text).not.toContain("Mailserver");
  await showPanel({ ...signing, hasEmail: true, mailed: true });
  expect(details()?.textContent).toContain(
    "Schreibzeug hat dir den Link per E-Mail geschickt. Dafür ging deine Adresse auch an den Mailserver",
  );
  expect(text).toContain(
    "Sehen können das die Person, der die Datei gehört, und wer diesen Server betreibt.",
  );
  // Das gilt auch für den Grund einer Ablehnung (#730).
  expect(text).not.toContain("Deinen Grund sieht nur");
  expect(text).toContain("Alles bleibt gespeichert, bis die ursprüngliche Datei endgültig gelöscht ist");
  expect(text).toContain("In Sicherungen des Servers kann es länger bleiben");
  // Wer ablehnt, steht in keinem PDF; wer unterschreibt, auch in dem, das die Nächsten öffnen. Die übrigen Zeiten
  // stehen erst im Bericht, und den gibt es nur, wenn alle unterschreiben (apps/server/src/signing/flow.ts).
  expect(text).toContain(
    "Unterschreibst du, stehen dein Name, deine Unterschrift und ihre Zeit im PDF, auch für alle, die danach ihren Link öffnen.",
  );
  expect(text).toContain("Haben alle unterschrieben, kommt ein Prüfbericht dazu");
  expect(text).toContain("diese Dateien können länger bleiben");
  expect(host.textContent).not.toContain("IP-Adresse");
});

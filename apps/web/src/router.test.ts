import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAccount } from "./api/account";
import type { Embed } from "./embed/embed";
import { createTextDrafts, textDrafts } from "./lib/text-drafts";
import { createAppRouter } from "./router";

const draft = {
  text: "nur hier",
  form: { encoding: "utf-8", bom: false, lineEnding: "lf" },
  bases: ["alt"],
  userId: "anna",
  fileId: "notiz",
  name: "Notiz.txt",
} as const;

describe("Anmeldung ohne Nachfrage im Frame von Kontext", () => {
  afterEach(() => {
    textDrafts.keepOnlyFor("niemand");
  });

  /** Führt von der Anmeldung zurück zur Datei, etwa mit der Zurück-Taste: Die Seite geht dann zu Kontext. */
  const backToFile = (signInWithProvider: () => Promise<() => void>) => {
    const queryClient = new QueryClient();
    const account = { ...createAccount("http://app.test"), signInWithProvider };
    queryClient.setQueryData(account.session.queryKey, null);
    const embed = { takeSilentSignIn: () => true } as unknown as Embed;
    const history = createMemoryHistory({ initialEntries: ["/edit/notiz"] });
    const router = createAppRouter({ queryClient, account, embed, oidc: true }, history);
    void router.load();
    return router;
  };

  it("nimmt ungespeicherten Text über das Neuladen der Seite mit", async () => {
    textDrafts.keep({ ...draft, bases: [...draft.bases] });
    const signIn = vi.fn(async () => () => {});
    backToFile(signIn);
    await vi.waitFor(() => expect(signIn).toHaveBeenCalled());
    // Die neu geladene Seite fängt mit leerem Arbeitsspeicher an.
    const reloaded = createTextDrafts();
    reloaded.keepOnlyFor("anna");
    expect(reloaded.read("notiz")?.text).toBe("nur hier");
  });

  it("behält ihn, wenn Kontext nicht zu erreichen ist", async () => {
    textDrafts.keep({ ...draft, bases: [...draft.bases] });
    const router = backToFile(() => Promise.reject(new Error("weg")));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(textDrafts.read("notiz")?.text).toBe("nur hier");
  });
});

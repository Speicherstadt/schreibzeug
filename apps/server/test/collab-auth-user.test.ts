import { describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";
import { MAX_MESSAGE_BYTES } from "../src/collab/limits";

/** Wer sich in einer Sitzung anmeldet, steht dort mit seinem Konto; was die Engine sonst über sich sagt, zählt nicht. */
const FILE = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";

const participantAfter = async (user: unknown) => {
  const hub = createHub({ access: async () => ({ version: 1, role: "view" }) });
  const id = (await hub.open(FILE, { id: "vera", name: "Vera" }, () => undefined)) as string;
  const started = performance.now();
  hub.message(id, { type: "auth", user });
  return { spent: performance.now() - started, participants: hub.session(FILE)?.participants };
};
const vera = { idOriginal: "vera", username: "Vera", view: true };

describe("die Anmeldung in einer Sitzung", () => {
  it.each([
    ["einem anderen Konto", { id: "anna", username: "Anna", view: false, indexUser: 7 }],
    ["nichts", undefined],
    ["einer Liste", ["anna"]],
  ])("nimmt Kennung und Namen vom Konto, auch mit %s als Nutzer", async (_, user) => {
    expect((await participantAfter(user)).participants).toMatchObject([{ ...vera, indexUser: 1 }]);
  });

  it("dauert nicht länger, wenn als Nutzer ein sehr langer Text kommt", async () => {
    const { spent, participants } = await participantAfter("a".repeat(MAX_MESSAGE_BYTES - 100));
    expect(participants).toMatchObject([vera]);
    // Üblich ist unter einer Millisekunde; die Grenze lässt einer langsamen CI viel Luft.
    expect(spent).toBeLessThan(1_000);
  });
});

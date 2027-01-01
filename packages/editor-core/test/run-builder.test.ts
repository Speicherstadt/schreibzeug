import { expect, it } from "vitest";
import { openWordDocument } from "../src/word";
import { createFakeEngine } from "./fake-engine";

const tick = () => new Promise((resolve) => setTimeout(resolve));

it("has nothing to show for a script whose lock the relay refuses", async () => {
  const engine = createFakeEngine();
  const opening = openWordDocument(engine.window, {
    bytes: new Uint8Array([80, 75, 3, 4]),
    title: "Angebot.docx",
    user: { id: "u1", name: "Anna" },
    convert: async (bytes) => ({ bytes, media: {} }),
  });
  await tick();
  const api = engine.api();
  api.emit("asc_onDocumentContentReady");
  const { runBuilder } = await opening;

  const { CollaborativeEditing, History } = api.WordControl.m_oLogicDocument;
  CollaborativeEditing.Get_GlobalLock = () => true;
  const answers: ((answer: { error?: string }) => void)[] = [];
  api.CoAuthoringApi.askLock = (_ids, callback) => void answers.push(callback as (typeof answers)[number]);
  // Zu zweit ändert die Engine erst, fragt am Ende der Aktion und nimmt nach einer Absage zurück
  // (word/Editor/Document.js private_CheckActionLock, word/Editor/CollaborativeEditing.js OnCallback_AskLock).
  api.callCommand = (_code, _isRecalculate, callback) => {
    History.Points.push({ Items: [{}] });
    History.Index = 0;
    api.CoAuthoringApi.askLock(["absatz"], () => {
      History.Index = -1;
    });
    callback({ inserted: 1, at: 1 });
  };
  const result = runBuilder("insert");
  await tick();
  answers[0]?.({ error: "gesperrt" });
  expect(await result).toBeUndefined();
});

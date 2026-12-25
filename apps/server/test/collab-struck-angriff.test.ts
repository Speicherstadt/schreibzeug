/** Angriff auf das Merken gestrichener Änderungen (session.ts `struck`), aus Sicht eines veränderten Clients. */
import { expect, it } from "vitest";
import { ANNA, change, startJournaled } from "./journal-harness";

it("merkt sich nicht für jede erneute Anmeldung auf derselben Verbindung etwas Gestrichenes", async () => {
  const server = await startJournaled();
  try {
    const file = server.addFile();
    const anna = await server.join(file, ANNA);
    const size = () => JSON.stringify(server.hub.session(file)).length;
    const rounds = (count: number) => {
      for (let n = 0; n < count; n++) {
        server.hub.message(anna.id, { type: "auth" });
        server.hub.message(anna.id, change(["x"]));
        server.hub.message(anna.id, { type: "unLockDocument", isSave: true, deleteIndex: 0 });
      }
    };
    rounds(10);
    const before = size();
    rounds(500);
    expect(server.hub.session(file)?.changes).toHaveLength(0);
    expect(server.hub.session(file)?.issued).toHaveLength(1);
    expect(size() - before).toBeLessThan(200);
  } finally {
    await server.stop();
  }
});

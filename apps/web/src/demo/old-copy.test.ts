import { sessionSaveHeaders } from "@schreibzeug/files-api";
import { expect, it } from "vitest";
import { createDemoApi } from "./api";
import { createMemoryFolder } from "./folder";
import { createMemoryMedia } from "./media";

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(check()).toBe(true);
};
/** The relay runs in the page (api.ts); `versionOf` tells it the newest version, as in the desktop app. */
it("refuses a version made from an old copy once every window is closed", async () => {
  const folder = createMemoryFolder();
  const media = createMemoryMedia(() => "blob:demo");
  const api = createDemoApi({
    folder,
    media: media.store,
    rootName: "D",
    user: { id: "demo", name: "Anna" },
  });
  const file = await folder.createFile(null, "Brief.docx", new Uint8Array([1]));
  if (!file.ok) throw new Error("no file");
  const { id } = file.value;
  const heard: Record<string, unknown>[] = [];
  const socket = api.connect(`wss://schreibzeug.app/api/collab/${id}`);
  socket.onmessage = ({ data }) => heard.push(JSON.parse(String(data)));
  await until(() => heard.some(({ type }) => type === "license"));
  const key = String(heard[0]?.key);
  const sign = async (byte: number) =>
    (
      await api.fetch(
        new Request(`https://schreibzeug.app/api/files/${id}/content`, {
          method: "PUT",
          headers: sessionSaveHeaders({ baseVersion: 1, index: 0, key, cuts: 0, replaces: true }),
          body: new Uint8Array([byte]),
        }),
      )
    ).status;
  expect(await sign(2)).toBe(200);
  const closed = Promise.withResolvers<void>();
  socket.onclose = () => closed.resolve();
  socket.close();
  await closed.promise;
  expect(await sign(3)).toBe(409);
});

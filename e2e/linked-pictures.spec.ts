import { createServer } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { strFromU8 } from "fflate";
import { collectErrors, expectEditorReady } from "./app";
import { changeAndSave, fileWith, openMade, type Parts, savedParts } from "./office-picture";
import { allowClipboard, frame, paste } from "./pasted-pictures";

/**
 * Ein Bild, das nur als Adresse im Dokument steht: x2t wollte es laden und wartete für immer (#563). Es bleibt ein
 * Verweis, und niemand ruft die Adresse ab (packages/ooxml/src/kept-pictures.ts).
 */

/** Ein Ziel, das jede Verbindung zählt, auch eine, die über TLS beginnen will. */
const startTarget = async () => {
  const seen = { connections: 0 };
  const server = createServer((socket) => {
    seen.connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port.");
  return { port: address.port, seen, close: () => server.close() };
};

const NOTICE = "Manche Bilder lassen sich hier nicht anzeigen.";

/** Die Verweise auf Bilder nach außen, und wie viele Bilder einen davon verwenden. */
const linksIn = (parts: Parts) => {
  const relations = Object.entries(parts)
    .filter(([name]) => name.endsWith(".rels"))
    .flatMap(([name, bytes]) =>
      [...strFromU8(bytes).matchAll(/<Relationship\s[^>]*\/image"[^>]*TargetMode="External"[^>]*>/g)].map(
        ([relation]) => ({
          owner: strFromU8(parts[name.replace(/_rels\/(.*)\.rels$/, "$1")] ?? new Uint8Array()),
          id: /\sId="([^"]*)"/.exec(relation)?.[1],
          target: /\sTarget="([^"]*)"/.exec(relation)?.[1],
        }),
      ),
    );
  return relations.map(({ owner, id, target }) => ({
    target,
    used: owner.split(`r:link="${id}"`).length - 1,
  }));
};

const expectPlaceholder = async (page: Page) => expect(page.getByText(NOTICE)).toBeVisible();

for (const kind of ["docx", "xlsx", "pptx"] as const)
  for (const protocol of ["http", "https"])
    test(`a .${kind} with a picture linked by ${protocol} opens, keeps the link and never asks for it`, async ({
      page,
    }, testInfo) => {
      const target = await startTarget();
      const address = `${protocol}://127.0.0.1:${target.port}/bild.png?a=1&amp;b=%C3%BC`;
      const requests: string[] = [];
      page.context().on("request", (request) => requests.push(request.url()));
      await openMade(page, testInfo, `link.${kind}`, await fileWith(kind, { main: address }));
      await expectPlaceholder(page);
      for (const time of ["first", "second"]) {
        const saved = await changeAndSave(page);
        expect(linksIn(saved), `${time} time`).toEqual([{ target: address, used: 1 }]);
        await page.reload();
        await expectEditorReady(page, collectErrors(page));
        await expectPlaceholder(page);
      }
      expect(requests.filter((url) => url.includes(`:${target.port}`))).toEqual([]);
      expect(target.seen.connections).toBe(0);
      target.close();
    });

test("a linked picture that is copied keeps its link twice, and a deleted one is gone", async ({
  page,
  context,
}, testInfo) => {
  await allowClipboard(context);
  const address = "https://bilder.example.org/bild.png";
  await openMade(page, testInfo, "kopie.docx", await fileWith("docx", { main: address }));
  // Das Bild steht oben auf der Seite, darunter der Text.
  await frame(page).click({ position: { x: 260, y: 250 } });
  await page.keyboard.press("Control+c");
  await paste(page, { x: 640, y: 560 });
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  await expect
    .poll(async () => linksIn(await savedParts(page)), { timeout: 20_000 })
    .toEqual([{ target: address, used: 2 }]);

  await frame(page).click({ position: { x: 640, y: 560 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  const emptied = await savedParts(page);
  expect(linksIn(emptied)).toEqual([]);
  expect(Object.keys(emptied).filter((name) => name.includes("media/"))).toEqual([]);
});

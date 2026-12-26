import { expect, test } from "@playwright/test";
import { strFromU8 } from "fflate";
import { collectErrors, expectEditorReady } from "./app";
import { withLinkedMedia, withLinkedSheet } from "./office-objects";
import { changeAndSave, openMade, type Parts } from "./office-picture";

/**
 * Tabellen, Filme und Töne, deren Datei woanders liegt: Die Adresse bleibt beim Speichern, und niemand ruft sie ab
 * (packages/ooxml/src/kept-sources.ts, #584).
 */

/** Die Verweise nach außen, und wie das Element aussieht, das ihn verwendet. */
const sourcesIn = (parts: Parts) =>
  Object.entries(parts)
    .filter(([name]) => name.endsWith(".rels"))
    .flatMap(([name, bytes]) =>
      [...strFromU8(bytes).matchAll(/<Relationship\s[^>]*TargetMode="External"[^>]*>/g)].map(([relation]) => {
        const owner = strFromU8(parts[name.replace(/_rels\/(.*)\.rels$/, "$1")] ?? new Uint8Array());
        const id = /\sId="([^"]*)"/.exec(relation)?.[1];
        const element = new RegExp(`<[^<>]*\\sr:(?:id|link)="${id}"[^<>]*>(?:<p:link[^<>]*>)?`).exec(
          owner,
        )?.[0];
        return {
          type: /\/(\w+)"/.exec(/\sType="[^"]*"/.exec(relation)?.[0] ?? "")?.[1],
          target: /\sTarget="([^"]*)"/.exec(relation)?.[1],
          element: element ?? "",
        };
      }),
    );

/** Verweise auf Filme und Töne in der Datei selbst, die es dort nicht gibt; PowerPoint hielte sie für beschädigt. */
const missingIn = (parts: Parts) =>
  Object.entries(parts)
    .filter(([name]) => name.endsWith(".rels"))
    .flatMap(
      ([, bytes]) => strFromU8(bytes).match(/<Relationship\s[^>]*\/(?:media|video|audio)"[^>]*>/g) ?? [],
    )
    .filter((relation) => !relation.includes('TargetMode="External"'))
    .filter((relation) => !parts[`ppt/media/${/\sTarget="[^"]*\/([^"/]*)"/.exec(relation)?.[1]}`]);

const HTTPS = "https://quelle.example/ordner/umsatz.xlsx?a=1&amp;b=%C3%BC";
const CASES = [
  {
    name: "a film from the web",
    kind: "pptx",
    type: "video",
    target: "https://filme.example/ordner/film.mp4",
  },
  { name: "a sound in a folder", kind: "pptx", type: "audio", target: "file:///C:/Eigene%20Dateien/ton.mp3" },
  { name: "a sheet from the web", kind: "docx", type: "oleObject", target: HTTPS },
  { name: "a sheet in a folder", kind: "docx", type: "oleObject", target: "file:///C:/Daten/umsatz.xlsx" },
  { name: "a sheet from the web", kind: "pptx", type: "oleObject", target: HTTPS },
] as const;

for (const { name, kind, type, target } of CASES)
  test(`a .${kind} keeps the address of ${name} and never asks for it`, async ({ page }, testInfo) => {
    const requests: string[] = [];
    page.context().on("request", (request) => requests.push(request.url()));
    const file = type === "oleObject" ? withLinkedSheet(kind, target) : withLinkedMedia(type, target);
    await openMade(page, testInfo, `quelle.${kind}`, await file);
    for (const time of ["first", "second"]) {
      const saved = await changeAndSave(page);
      const all = sourcesIn(saved);
      // Zu einem Film oder Ton schreibt x2t einen zweiten Verweis, den kein Element verwendet.
      const again = all.filter((source) => source.type === "media");
      expect(again, `${time} time`).toEqual(
        type === "oleObject" ? [] : [{ type: "media", target, element: "" }],
      );
      expect(missingIn(saved), `${time} time`).toEqual([]);
      const sources = all.filter((source) => source.type !== "media");
      expect(sources, `${time} time`).toEqual([{ type, target, element: expect.any(String) }]);
      const element = sources[0]?.element ?? "";
      if (type !== "oleObject") expect(element).toContain(`<a:${type}File `);
      else if (kind === "docx")
        expect(element).toMatch(/ProgID="Excel\.Sheet\.12".* Type="Link" UpdateMode="Always"/);
      else expect(element).toMatch(/progId="Excel\.Sheet\.12".*><p:link updateAutomatic="1"/);
      await page.reload();
      await expectEditorReady(page, collectErrors(page));
    }
    expect(requests.filter((url) => /example|umsatz|film|ton\.mp3/.test(url))).toEqual([]);
  });

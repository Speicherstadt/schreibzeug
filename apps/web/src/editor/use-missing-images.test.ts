import { expect, it } from "vitest";
import { missingImagesText } from "./use-missing-images";

const FOREIGN = "Bilder von fremden Adressen wurden nicht übernommen.";

it("says each reason once, however many pictures it holds for", () => {
  const text = missingImagesText([{ reason: "foreign" }, { reason: "foreign" }, { reason: "unsupported" }]);
  expect(text.split(FOREIGN)).toHaveLength(2);
  expect(text).toContain("Das ist kein Bild im Format PNG, JPEG, GIF oder BMP.");
});

it("calls a picture nobody could store by the server's reason", () => {
  const refused = Object.assign(new Error(), {
    status: 413,
    error: { kind: "too_large", code: "file_too_large" },
  });
  expect(missingImagesText([{ reason: "failed", error: refused }])).toContain("Die Datei ist zu groß.");
  expect(missingImagesText([{ reason: "failed", error: new TypeError("Failed to fetch") }])).toContain(
    "Der Server ist nicht erreichbar.",
  );
});

it("says a way on that works for a picture from another page", () => {
  expect(missingImagesText([{ reason: "foreign" }])).toBe(
    `${FOREIGN} Speichere das Bild und nimm „Einfügen → Bild …“.`,
  );
});

it("says that the document takes nothing where one may only look", () => {
  expect(missingImagesText([{ reason: "readOnly" }])).toBe(
    "Hier lässt sich nichts einfügen: Das Dokument ist nur zum Ansehen offen.",
  );
});

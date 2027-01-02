import { execFileSync } from "node:child_process";
import { formular, hasPoppler, tempFile } from "@schreibzeug/pdf-sign/testing/pdfs";
import { describe, expect, it } from "vitest";
import { enterReport, type Report, withReportPages } from "../src/signing/report";

const AT = new Date("2026-12-31T10:00:00Z");
type Event = Report["events"][number];
const event = (kind: Event["kind"], signerName: string | null, byRequester = false): Event => ({
  kind,
  signerName,
  byRequester,
  at: AT,
  sha256: "ab".repeat(32),
});

/** Der Bericht auf den Seiten, die für diese Personen vorgesehen sind; null, wenn er nicht passt. */
const reported = async (names: string[], events: Event[], mailed: string[] = []) => {
  const prepared = await withReportPages(formular, names, mailed);
  if (!prepared.ok) throw new Error(prepared.error);
  const { pdf, pages } = prepared.value;
  const report = {
    document: "Vertrag.pdf",
    requester: "Olga",
    events: [event("created", null, true), ...events],
    byMail: mailed.length > 0,
  };
  const entered = await enterReport(pdf, pages, report, AT);
  if (entered && !entered.ok) throw new Error(entered.error);
  return { pages, file: entered && tempFile(entered.value, "bericht.pdf") };
};
const textOf = (file: string | null, page: number) =>
  execFileSync("pdftotext", ["-f", `${page}`, "-l", `${page}`, file ?? "", "-"], {
    encoding: "utf8",
  }).replace(/\s+/g, " ");

/** Die Wörter einer Seite mit ihrer Lage in Punkten von oben links. */
const wordsOf = (file: string | null, page: number) =>
  Array.from(
    execFileSync("pdftotext", ["-bbox", "-f", `${page}`, "-l", `${page}`, file ?? "", "-"], {
      encoding: "utf8",
    }).matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)/g),
    ([, left, top, right, bottom, text]) => ({
      left: Number(left),
      top: Number(top),
      right: Number(right),
      bottom: Number(bottom),
      text,
    }),
  );

const TEN = Array.from({ length: 10 }, (_, index) => `Person Nummer ${index}`);
const everything = (name: string) => [
  event("opened", name, true),
  event("opened", name),
  event("signed", name, true),
];

describe.skipIf(!hasPoppler("pdfsig"))("the pages of the report", () => {
  it("say so where one was not needed", async () => {
    // Zwei Seiten für den Fall, dass alle öffnen und die anfordernde Person dabei ist; hier öffnet niemand.
    const names = TEN.slice(0, 4);
    const { pages, file } = await reported(
      names,
      names.map((name) => event("signed", name)),
    );
    expect(pages).toBe(2);
    expect(textOf(file, 3)).toContain("Signed: Person Nummer 3");
    expect(textOf(file, 4)).toContain("Diese Seite wurde nicht gebraucht. / This page was not needed.");
  });

  it("name the requester's browser at the person's event, not where the request was created", async () => {
    const { file } = await reported(
      ["Anna", "Bernd"],
      [event("signed", "Anna", true), event("signed", "Bernd")],
    );
    const hint = "(im Browser der damals anfordernden Person / in the browser of the requester at the time)";
    const text = textOf(file, 3);
    expect(text).toContain(`Unterschrieben / Signed: Anna ${hint}`);
    expect(text.split(hint)).toHaveLength(2);
  });

  it("hold everything ten people with usual names can do", async () => {
    expect((await reported(TEN, TEN.flatMap(everything))).file).not.toBeNull();
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])("hold it with an email to each of %i people", async (count) => {
    const names = TEN.slice(0, count).map((name) => `${name} ${"W".repeat(80)}`);
    const events = names.flatMap((name) => [{ ...event("mailed", name), sha256: null }, ...everything(name)]);
    expect((await reported(names, events, names)).file).not.toBeNull();
  });

  it.each([
    ["usual names", TEN],
    ["the longest names", ["W".repeat(100), "王".repeat(100), "Anna Berger"]],
  ])("keep their text inside the margins and above the page number: %s", async (_, names) => {
    const { pages, file } = await reported(names, names.flatMap(everything));
    for (let page = 3; page < 3 + pages; page += 1) {
      const words = wordsOf(file, page);
      const left = Math.min(...words.map((word) => word.left));
      // Rechts so viel Rand wie links, auf einer Seite 595,28 Punkte breit.
      expect(Math.max(...words.map((word) => word.right))).toBeLessThanOrEqual(595.28 - left + 0.5);
      const footer = words.filter((word) => word.top > 790);
      expect(footer.map((word) => word.text).join(" ")).toBe(
        `Prüfbericht / Audit report, ${page - 2} / ${pages}`,
      );
    }
  });

  it("cut a long file name between characters, not inside a code point", async () => {
    const prepared = await withReportPages(formular, ["Anna"]);
    if (!prepared.ok) throw new Error(prepared.error);
    const { pdf, pages } = prepared.value;
    const report = { document: `${"王".repeat(100)}.pdf`, requester: "Olga", events: [] };
    const entered = await enterReport(pdf, pages, report, AT);
    if (!entered?.ok) throw new Error("kein Bericht");
    const shown = textOf(tempFile(entered.value, "bericht.pdf"), 3);
    expect(shown).toContain("…");
    // „王“ ist U+738B; „[U+738…“ nennte ein anderes Zeichen.
    expect(shown).not.toMatch(/\[U?\+?[0-9A-F]*…/);
  });
});

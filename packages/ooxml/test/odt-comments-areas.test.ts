import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { repairOdtComments } from "../src";

const start = (id: number) =>
  `<office:annotation office:name="comment_${id}"><text:p>S${id}</text:p></office:annotation>`;
const point = "<office:annotation><text:p>S0</text:p></office:annotation>";
const end = (id: number) => `<office:annotation-end office:name="comment_${id}"/>`;
const span = (text: string) => `<text:span>${text}</text:span>`;
const area = (kind: string, inner: string) => `<style:${kind}><text:p>${inner}</text:p></style:${kind}>`;
const pages = (first: string, second: string) =>
  `<style:master-page style:name="Standard">${first}</style:master-page><style:master-page style:name="MasterPage2">${second}</style:master-page>`;
const pack = (styles: string) =>
  zipSync({
    "content.xml": strToU8('<style:style style:master-page-name="MasterPage2"/>'),
    "styles.xml": strToU8(styles),
  });
const repaired = (styles: string) =>
  strFromU8(unzipSync(repairOdtComments(pack(styles)))["styles.xml"] ?? new Uint8Array());

describe("repairOdtComments, one header or footer at a time", () => {
  it("leaves a file with an empty comment before its reply as it is", () => {
    const odt = pack(
      pages(
        area(
          "header",
          `<text:span><office:annotation office:name="comment_0"/></text:span>${start(1)}${span("Wort")}${end(0)}${end(1)}`,
        ),
        area("header", `<text:span/>${span("Wort")}${end(0)}${end(1)}`),
      ),
    );
    expect(repairOdtComments(odt)).toBe(odt);
  });
  it.each(["header-first", "header-left", "footer-first", "footer-left"])(
    "moves a comment in a %s",
    (kind) => {
      const [marked, loose] = [start(0) + span("Wort") + end(0), span("Wort") + end(0)];
      expect(repaired(pages(area(kind, marked), area(kind, loose)))).toBe(
        pages(area(kind, span("Wort")), area(kind, marked)),
      );
    },
  );

  it("starts a comment right before its end where the headers differ before it", () => {
    expect(
      repaired(
        pages(
          area("header", span("Eins ") + start(0) + span("Wort") + end(0)),
          area("header", span("Zwei ganz anders ") + span("Wort") + end(0)),
        ),
      ),
    ).toBe(
      pages(
        area("header", span("Eins ") + span("Wort")),
        area("header", span("Zwei ganz anders ") + span("Wort") + start(0) + end(0)),
      ),
    );
  });

  it("does not move two comments with the same name", () => {
    const twice = area("header", start(0) + span("A") + end(0) + start(0) + span("B") + end(0));
    expect(repaired(pages(twice, area("header", span("A") + end(0) + span("B") + end(0))))).toBe(
      pages(twice, area("header", span("A") + span("B"))),
    );
  });

  it("returns the same bytes when only an empty span could be written differently", () => {
    const odt = pack(pages("", area("header", `<text:span/>${point}`)));
    expect(repairOdtComments(odt)).toBe(odt);
  });
});

const entwurf = (name: string, comment: string) =>
  `<style:master-page style:name="${name}">${area("header", `<text:span>Ein Entwurf${comment}</text:span>`)}</style:master-page>`;

// „Standard“ ist bei x2t die Seitenvorlage des letzten Abschnitts; der erste hat keinen Kommentar.
it("moves the comment of the last section into its header, not into the same one of the first", () => {
  const styles = (standard: string, first: string, last: string) =>
    entwurf("Standard", standard) + entwurf("MasterPage2", first) + entwurf("MasterPage3", last);
  const odt = zipSync({
    "content.xml": strToU8(
      '<style:style style:master-page-name="MasterPage2"/><style:style style:master-page-name="MasterPage3"/>',
    ),
    "styles.xml": strToU8(styles(start(0), "", "")),
  });
  const moved = strFromU8(unzipSync(repairOdtComments(odt))["styles.xml"] ?? new Uint8Array());
  expect(moved).toBe(styles("", "", point));
});

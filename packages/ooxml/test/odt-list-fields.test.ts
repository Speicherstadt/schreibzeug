import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareOdt } from "../src";
import { growth } from "./growth";

const contentOf = (odt: Uint8Array, part = "content.xml") =>
  strFromU8(unzipSync(odt)[part] ?? new Uint8Array());
const pack = (xml: string, part = "content.xml") => zipSync({ [part]: strToU8(xml) }, { level: 9 });
const prepared = (xml: string, part?: string) => contentOf(prepareOdt(pack(xml, part)), part);

// x2t liest `form:value` einer Auswahlliste als Zahl und stürzt an jedem anderen Wert ab.
describe("the lists of an .odt", () => {
  it.each(["combobox", "listbox"])("have only their current value in a %s", (kind) => {
    expect(
      prepared(
        `<form:${kind} form:id="control1" form:value="Rot" form:current-value="Blau" form:dropdown="true"><form:item form:label="Rot"/></form:${kind}>`,
      ),
    ).toBe(
      `<form:${kind} form:id="control1" form:current-value="Blau" form:dropdown="true"><form:item form:label="Rot"/></form:${kind}>`,
    );
  });

  // Ohne zeigte der Editor „Select item“.
  it("take the default value where the current one is missing", () => {
    expect(prepared(`<form:combobox form:id="a"\n form:value = 'Rot &amp; "Rund"'/>`)).toBe(
      `<form:combobox form:id="a" form:current-value = 'Rot &amp; "Rund"'/>`,
    );
  });

  it("are read in headers and footers too", () => {
    const list = '<form:combobox form:value="Rot" form:current-value="Rot"/>';
    expect(prepared(`<style:header>${list}</style:header>`, "styles.xml")).toBe(
      '<style:header><form:combobox form:current-value="Rot"/></style:header>',
    );
  });

  it("keep a value that only looks like the attribute", () => {
    const odt = pack(`<form:combobox form:name=' form:value="Rot"' form:current-value="x > y"/>`);
    expect(prepareOdt(odt)).toBe(odt);
  });

  it("leave other fields alone", () => {
    const odt = pack('<form:date form:value="24.12.2026"/><form:checkbox form:value="☒"/><form:combobox/>');
    expect(prepareOdt(odt)).toBe(odt);
  });

  // Die Datei kann von Fremden kommen, und das läuft im Hauptthread der Seite.
  it.each([
    ["attributes", "a='b' "],
    ["unfinished attributes", "a= "],
    ["spaces", " "],
    ["open quotes", 'a="'],
    ["values", 'form:value="Rot" '],
  ])("take linear time with many %s", (_, piece) => {
    const field = `<form:combobox ${piece.repeat(9_900 / piece.length)}/>`;
    expect(growth(prepareOdt, (n) => pack(field.repeat(n)), 50)).toBeLessThan(24);
  });

  it("stay as they are in a tag no word processor writes", () => {
    const odt = pack(`<form:combobox ${"a='b' ".repeat(2_000)} form:value="Rot"/>`);
    expect(prepareOdt(odt)).toBe(odt);
  });
});

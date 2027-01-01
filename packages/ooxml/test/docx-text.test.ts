import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { blocksOf, docx, docxContent, headingStyles, paragraphXml, TEMPLATES } from "../src";

/** Text eines .docx: Absätze, Tabellen, Gelöschtes, Feldbefehle, Sonderzeichen, Kopf- und Fußzeilen. */

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const cell = (text: string) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;

describe("docx text", () => {
  it("marks headings by their style and list items by their level", () => {
    const styles = `<w:styles ${W}>
      <w:style w:type="paragraph" w:styleId="Berschrift1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Eigene"><w:name w:val="Meine Überschrift"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
      <w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/></w:style>
      <w:style w:type="character" w:styleId="Fett"><w:name w:val="heading 4"/></w:style>
    </w:styles>`;
    const headings = headingStyles(styles);
    expect(headings).toEqual(
      new Map([
        ["Berschrift1", 1],
        ["Eigene", 3],
        ["Titel", 1],
      ]),
    );
    const paragraph = (properties: string, text: string) =>
      `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
    const xml = `<w:body ${W}>
      ${paragraph('<w:pStyle w:val="Titel"/>', "Angebot")}
      ${paragraph('<w:pStyle w:val="Eigene"/>', "Leistungen")}
      ${paragraph('<w:pStyle w:val="Heading2"/>', "Ohne styles.xml")}
      ${paragraph('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr>', "Punkt")}
      ${paragraph('<w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr>', "Unterpunkt")}
      ${paragraph('<w:numPr><w:numId w:val="0"/></w:numPr>', "Keine Liste mehr")}
      ${paragraph("", "Text")}</w:body>`;
    expect(blocksOf(xml, headings)).toEqual([
      { type: "paragraph", text: "Angebot", heading: 1 },
      { type: "paragraph", text: "Leistungen", heading: 3 },
      { type: "paragraph", text: "Ohne styles.xml", heading: 2 },
      { type: "paragraph", text: "Punkt", list: 0 },
      { type: "paragraph", text: "Unterpunkt", list: 1 },
      { type: "paragraph", text: "Keine Liste mehr" },
      { type: "paragraph", text: "Text" },
    ]);
  });

  it("reads paragraphs with their runs, tabs, breaks and escaped characters", () => {
    const xml = `<w:body ${W}><w:p><w:r><w:t xml:space="preserve">Rechnung </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>A &amp; B</w:t></w:r></w:p>
      <w:p><w:r><w:t>eins</w:t><w:tab/><w:t>zwei</w:t><w:br/><w:t>drei</w:t></w:r></w:p><w:p/><w:p><w:pPr/></w:p></w:body>`;
    expect(blocksOf(xml)).toEqual([
      { type: "paragraph", text: "Rechnung A & B" },
      { type: "paragraph", text: "eins\tzwei\ndrei" },
      { type: "paragraph", text: "" },
      { type: "paragraph", text: "" },
    ]);
  });

  it("reads tables row by row, a cell's paragraphs as lines", () => {
    const xml = `<w:body ${W}><w:tbl><w:tblPr/><w:tr>${cell("Pos.")}${cell("Beschreibung")}</w:tr>
      <w:tr>${cell("1")}<w:tc><w:p><w:r><w:t>Beratung</w:t></w:r></w:p><w:p><w:r><w:t>vor Ort</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      <w:p><w:r><w:t>danach</w:t></w:r></w:p></w:body>`;
    expect(blocksOf(xml)).toEqual([
      {
        type: "table",
        rows: [
          ["Pos.", "Beschreibung"],
          ["1", "Beratung\nvor Ort"],
        ],
      },
      { type: "paragraph", text: "danach" },
    ]);
  });

  it("puts a table inside a cell into that cell's lines", () => {
    const inner = `<w:tbl><w:tr>${cell("a")}${cell("b")}</w:tr></w:tbl>`;
    const xml = `<w:body ${W}><w:tbl><w:tr><w:tc>${inner}<w:p/></w:tc></w:tr></w:tbl></w:body>`;
    expect(blocksOf(xml)).toEqual([{ type: "table", rows: [["a\tb\n"]] }]);
  });

  it("leaves out deleted text and field codes", () => {
    const xml = `<w:body ${W}><w:p><w:del><w:r><w:delText>alt</w:delText></w:r></w:del><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:t>neu</w:t></w:r></w:p></w:body>`;
    expect(blocksOf(xml)).toEqual([{ type: "paragraph", text: "neu" }]);
  });

  const textOf = (run: string) => {
    const [block] = blocksOf(`<w:body ${W}><w:p>${run}</w:p></w:body>`);
    return block?.type === "paragraph" ? block.text : undefined;
  };

  it("keeps a non-breaking hyphen, and leaves out an optional one", () => {
    expect(textOf("<w:r><w:noBreakHyphen/><w:t>50,00 €</w:t></w:r>")).toBe("-50,00 €");
    expect(textOf("<w:r><w:noBreakHyphen></w:noBreakHyphen><w:t>50,00 €</w:t></w:r>")).toBe("-50,00 €");
    expect(textOf("<w:r><w:t>E</w:t><w:noBreakHyphen/><w:t>Mail</w:t></w:r>")).toBe("E-Mail");
    expect(textOf("<w:r><w:t>Rech</w:t><w:softHyphen/><w:t>nung</w:t></w:r>")).toBe("Rechnung");
  });

  it.each(["F02D", "f02d", "002D", "2D"])(
    "reads the minus of the font Symbol (%s), and no other symbol",
    (char) => {
      const symbol = (font: string, code: string) => `<w:r><w:sym w:font="${font}" w:char="${code}"/></w:r>`;
      const amount = "<w:r><w:t>50,00 €</w:t></w:r>";
      expect(textOf(symbol("Symbol", char) + amount)).toBe("-50,00 €");
      // Dieselbe Stelle in einer anderen Schrift ist ein anderes Zeichen, etwa ein Bild.
      expect(textOf(symbol("Wingdings", char) + amount)).toBe("50,00 €");
      expect(textOf(symbol("Symbol", "F0B7") + amount)).toBe("50,00 €");
    },
  );

  it("leaves out a deleted hyphen, tab or break, but not what follows it", () => {
    const deleted = "<w:del><w:r><w:noBreakHyphen/><w:tab/><w:br/><w:delText>40</w:delText></w:r></w:del>";
    expect(textOf(`${deleted}<w:r><w:t>50,00 €</w:t></w:r>`)).toBe("50,00 €");
    // Der Name dessen, der gelöscht hat, darf in XML ein ">" enthalten, auch als "/>".
    for (const author of ["A&gt;B", "Max &lt;m@example.org>", "A/>B"]) {
      const by = `w:author="${author}" w:id="1"`;
      expect(textOf(`${deleted.replace("<w:del>", `<w:del ${by}>`)}<w:r><w:t>50,00 €</w:t></w:r>`)).toBe(
        "50,00 €",
      );
      expect(textOf(`<w:pPr><w:rPr><w:del ${by}/></w:rPr></w:pPr><w:r><w:t>50,00 €</w:t></w:r>`)).toBe(
        "50,00 €",
      );
    }
    const quoted = deleted.replace("<w:del>", `<w:del w:author='A/>B "C"'>`);
    expect(textOf(`${quoted}<w:r><w:t>50,00 €</w:t></w:r>`)).toBe("50,00 €");
    // Fehlt das Ende, ist alles Weitere gelöscht.
    expect(textOf(`<w:r><w:t>50,00 €</w:t></w:r>${deleted.replace("</w:del>", "")}`)).toBeUndefined();
    // Ein leeres <w:del/> sagt nur, dass die Absatzmarke gelöscht ist.
    const mark = "<w:pPr><w:rPr><w:del/></w:rPr></w:pPr>";
    expect(textOf(`${mark}<w:r><w:noBreakHyphen/><w:t>50,00 €</w:t></w:r>`)).toBe("-50,00 €");
  });

  it("finds the end of a deletion with a space in its end tag, a deletion inside, or a very long tag", () => {
    const hyphen = "<w:r><w:noBreakHyphen/></w:r>";
    const amount = "<w:r><w:t>50,00 €</w:t></w:r>";
    expect(textOf(`<w:del>${hyphen}</w:del >${hyphen}${amount}`)).toBe("-50,00 €");
    expect(textOf(`<w:del><w:del>${hyphen}</w:del>${hyphen}</w:del>${amount}`)).toBe("50,00 €");
    expect(textOf(`<w:del${" ".repeat(2_000_000)}>${hyphen}</w:del>${amount}`)).toBe("50,00 €");
  });

  describe("a field (17.16.18)", () => {
    const char = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
    const code = (text: string) => `<w:r><w:instrText xml:space="preserve">${text}</w:instrText></w:r>`;
    const text = (value: string) => `<w:r><w:t>${value}</w:t></w:r>`;
    const hyphen = "<w:r><w:noBreakHyphen/></w:r>";
    const linesOf = (body: string) =>
      blocksOf(`<w:body ${W}>${body}</w:body>`).map((block) => block.type === "paragraph" && block.text);

    it("leaves out a hyphen, tab or symbol in its code, but keeps those of its result", () => {
      const others = '<w:r><w:tab/><w:sym w:font="Symbol" w:char="F02D"/></w:r>';
      const link = char("begin") + code('HYPERLINK "https://e') + hyphen + others + code('mail.example"');
      const result = text("E") + hyphen + text("Mail");
      expect(textOf(link + char("separate") + result + char("end") + hyphen + text("Link"))).toBe(
        "E-Mail-Link",
      );
    });

    it("may have no result, and may be part of another field's code", () => {
      const entry = char("begin") + code('XE "E') + hyphen + code('Mail"') + char("end");
      expect(textOf(entry + hyphen + text("50,00 €"))).toBe("-50,00 €");
      const inner = char("begin") + code("MERGEFIELD A") + char("separate") + hyphen + char("end");
      const outer = char("begin") + code("IF") + inner + hyphen + char("separate");
      expect(textOf(outer + text("50,00 €") + char("end"))).toBe("50,00 €");
    });

    it("may be part of another field's result, which goes on in the next paragraph", () => {
      const page = char("begin") + code("PAGEREF") + hyphen + char("separate") + text("3") + char("end");
      const first = char("begin") + code("TOC") + char("separate") + text("E") + hyphen + text("Mail ");
      const next = text("B") + hyphen + text("C") + char("end");
      expect(linesOf(`<w:p>${first}${page}${hyphen}</w:p><w:p>${next}</w:p>`)).toEqual(["E-Mail 3-", "B-C"]);
    });

    it("does not take the sign of a later paragraph when it has no end", () => {
      const open = `<w:p>${char("begin")}${text("a")}${hyphen}</w:p>`;
      expect(linesOf(`${open}<w:p>${hyphen}${text("50,00 €")}</w:p>`)).toEqual(["a", "-50,00 €"]);
      expect(textOf(char("end") + char("separate") + hyphen + text("1"))).toBe("-1");
    });
  });

  it("reads a package with its headers and footers", () => {
    const part = (body: string) => `<w:hdr ${W}>${body}</w:hdr>`;
    const bytes = zipSync({
      "word/document.xml": strToU8(
        `<w:document ${W}><w:body>${paragraphXml([{ text: "Text" }])}</w:body></w:document>`,
      ),
      "word/header1.xml": strToU8(part(paragraphXml([{ text: "Kopf" }]))),
      "word/footer1.xml": strToU8(part(paragraphXml([{ text: "IBAN DE02 1203 0000 0000 2020 51" }]))),
    });
    expect(docxContent(bytes)).toEqual({
      body: [{ type: "paragraph", text: "Text" }],
      headers: [{ type: "paragraph", text: "Kopf" }],
      footers: [{ type: "paragraph", text: "IBAN DE02 1203 0000 0000 2020 51" }],
    });
  });

  it("reads the documents the package writes, the invoice template among them", () => {
    expect(docxContent(docx([paragraphXml([{ text: "Hallo" }])])).body).toEqual([
      { type: "paragraph", text: "Hallo" },
    ]);
    const invoice = TEMPLATES.find((template) => template.id === "rechnung");
    if (!invoice) throw new Error("no invoice template");
    const { body } = docxContent(invoice.bytes());
    expect(body).toContainEqual({ type: "paragraph", text: "Rechnung" });
    expect(body).toContainEqual({
      type: "table",
      rows: [
        ["Pos.", "Beschreibung", "Menge", "Einzelpreis", "Gesamt"],
        ["1", "[Leistung]", "1", "0,00 €", "0,00 €"],
        ["2", "[Leistung]", "1", "0,00 €", "0,00 €"],
      ],
    });
  });
});

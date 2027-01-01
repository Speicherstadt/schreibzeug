import { readFileSync } from "node:fs";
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
      ${paragraph('<w:pStyle w:val="Heading2"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr>', "1.1 Umfang")}
      ${paragraph("", "Text")}</w:body>`;
    expect(blocksOf(xml, headings)).toEqual([
      { type: "paragraph", text: "Angebot", heading: 1 },
      { type: "paragraph", text: "Leistungen", heading: 3 },
      { type: "paragraph", text: "Ohne styles.xml", heading: 2 },
      { type: "paragraph", text: "Punkt", list: 0 },
      { type: "paragraph", text: "Unterpunkt", list: 1 },
      { type: "paragraph", text: "Keine Liste mehr" },
      { type: "paragraph", text: "1.1 Umfang", heading: 2 },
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

  describe("a text box (<w:txbxContent>)", () => {
    const p = (...inner: string[]) => `<w:p>${inner.join("")}</w:p>`;
    const r = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const box = (...content: string[]) => `<w:txbxContent>${content.join("")}</w:txbxContent>`;
    /** Wie Word ein Textfeld speichert: als Form und, für ältere Programme, noch einmal als VML. */
    const saved = (...content: string[]) =>
      `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx>${box(...content)}</wps:txbx></w:drawing></mc:Choice>` +
      `<mc:Fallback><w:pict><v:textbox>${box(...content)}</v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
    const read = (...body: string[]) => blocksOf(`<w:body ${W}>${body.join("")}</w:body>`);
    const text = (value: string) => ({ type: "paragraph", text: value });
    const inBox = (value: string, box = 1) => ({ ...text(value), box });

    it("keeps the text of the paragraph it stands in, and follows it", () => {
      expect(read(p(r("vor "), box(p(r("innen"))), r(" nach")), p(r("danach")))).toEqual([
        text("vor  nach"),
        inBox("innen"),
        text("danach"),
      ]);
      expect(read(p(saved(p(r("innen"))), r("Rechnung Nr. 4711")))).toEqual([
        text("Rechnung Nr. 4711"),
        inBox("innen"),
      ]);
    });

    it("may stand beside another one, in another one, and hold a table", () => {
      expect(read(p(saved(p(r("eins")), p(r("zwei"))), r("außen"), saved(p(r("drei")))))).toEqual([
        text("außen"),
        inBox("eins"),
        inBox("zwei"),
        inBox("drei", 2),
      ]);
      expect(read(p(r("außen"), saved(p(r("Mitte"), saved(p(r("innen")))))))).toEqual([
        text("außen"),
        inBox("Mitte"),
        inBox("innen", 2),
      ]);
      expect(
        read(p(r("außen"), saved(`<w:tbl><w:tr>${cell("a")}${cell("b")}</w:tr></w:tbl>`, "<w:p/>"))),
      ).toEqual([text("außen"), { type: "table", rows: [["a", "b"]] }, inBox("")]);
    });

    it("comes before its paragraph's empty line when that has no text, also in a cell", () => {
      expect(read(p(saved(p(r("eins"))), saved(p(r("zwei")))), p(r("danach")))).toEqual([
        inBox("eins"),
        inBox("zwei", 2),
        text(""),
        text("danach"),
      ]);
      const table = `<w:tbl><w:tr><w:tc>${p(saved(p(r("innen"))))}${p(r("Zelle"))}</w:tc></w:tr></w:tbl>`;
      expect(read(table)).toEqual([{ type: "table", rows: [["innen\n\nZelle"]] }]);
    });

    it("leaves the heading and the list of an empty paragraph with its empty line", () => {
      const style = '<w:pPr><w:pStyle w:val="Heading2"/></w:pPr>';
      const item = '<w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr></w:pPr>';
      expect(read(p(style, saved(p(r("innen")))), p(item, saved(p(r("Punkt")))))).toEqual([
        inBox("innen"),
        { ...text(""), heading: 2 },
        inBox("Punkt", 2),
        { ...text(""), list: 1 },
      ]);
    });

    it("without text is read once, and without content does not swallow what follows", () => {
      expect(read(p(saved("<w:p/>"), r("außen")))).toEqual([text("außen"), inBox("")]);
      expect(read(p("<w:r><w:txbxContent/></w:r>", r("außen")), p(r("danach")))).toEqual(
        ["außen", "danach"].map(text),
      );
    });

    it("in a table cell belongs to the lines of that cell", () => {
      const table = `<w:tbl><w:tblGrid/><w:tr><w:tc>${p(saved(p(r("innen")), `<w:tbl><w:tr>${cell("a")}${cell("b")}</w:tr></w:tbl>`), r("Zelle"))}</w:tc>${cell("rechts")}</w:tr></w:tbl>`;
      expect(read(table)).toEqual([{ type: "table", rows: [["Zelle\ninnen\na\tb", "rechts"]] }]);
    });

    it("changes neither the heading, the list nor an open field of its paragraph", () => {
      const heading = '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>';
      const item = '<w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr></w:pPr>';
      expect(read(p(heading, saved(p(item, r("Punkt"))), r("Titel")))).toEqual([
        { type: "paragraph", text: "Titel", heading: 1 },
        { type: "paragraph", text: "Punkt", list: 1, box: 1 },
      ]);
      const field = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
      const code = p(
        field("begin"),
        saved(p(r("innen"))),
        "<w:r><w:tab/></w:r>",
        field("separate"),
        r("5"),
        field("end"),
      );
      expect(read(code)).toEqual([text("5"), inBox("innen")]);
    });
  });

  it("reads a document Word saved with a text box, its text once", () => {
    const file = new URL("../../../test-files/fidelity/textbox-rounded-corners.docx", import.meta.url);
    const words = docxContent(new Uint8Array(readFileSync(file))).body;
    expect(words).toEqual([
      { type: "paragraph", text: "Shape with rounded corners. " },
      {
        type: "table",
        rows: [
          ["a", "b"],
          ["c", "d"],
        ],
      },
      { type: "paragraph", text: "This has complex content.", box: 1 },
    ]);
  });

  it("reads the first alternative (<mc:AlternateContent>) that has text, once", () => {
    const t = (text: string) => `<w:t>${text}</w:t>`;
    const read = (...branches: string[]) =>
      blocksOf(
        `<w:body ${W}><w:p><w:r><mc:AlternateContent>${branches.join("")}</mc:AlternateContent>${t(".")}</w:r></w:p></w:body>`,
      );
    const choice = (text: string) => `<mc:Choice Requires="wps">${t(text)}</mc:Choice>`;
    const fallback = `<mc:Fallback>${t("alt")}</mc:Fallback>`;
    expect(read(choice("neu"), choice("anders"), fallback)).toEqual([{ type: "paragraph", text: "neu." }]);
    expect(read(fallback)).toEqual([{ type: "paragraph", text: "alt." }]);
    expect(read('<mc:Choice Requires="wps"/>', fallback)).toEqual([{ type: "paragraph", text: "alt." }]);
    expect(read('<mc:Choice Requires="wps"></mc:Choice>', fallback)).toEqual([
      { type: "paragraph", text: "alt." },
    ]);
    const emoji =
      '<mc:Choice Requires="w16se"><w16se:symEx w16se:font="Segoe UI Emoji" w16se:char="1F60A"/></mc:Choice>';
    const plain = `<mc:Fallback>${t("😊")}</mc:Fallback>`;
    expect(read(emoji, plain)).toEqual([{ type: "paragraph", text: "😊." }]);
    const nested = `<mc:AlternateContent>${emoji}${plain}</mc:AlternateContent>`;
    expect(read(`<mc:Choice Requires="wps">${nested}</mc:Choice>`, fallback)).toEqual([
      { type: "paragraph", text: "😊." },
    ]);
  });

  it("takes an alternative whose tab, break, hyphen or symbol it reads, and none that is empty for it", () => {
    const read = (choice: string, fallback: string) =>
      blocksOf(
        `<w:body ${W}><w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps">${choice}</mc:Choice><mc:Fallback><w:t>${fallback}</w:t></mc:Fallback></mc:AlternateContent></w:r></w:p></w:body>`,
      ).map((block) => (block.type === "paragraph" ? block.text : block.rows));
    expect(read("<w:tab/>", "alt")).toEqual(["\t"]);
    expect(read("<w:br/>", "alt")).toEqual(["\n"]);
    expect(read("<w:cr/>", "alt")).toEqual(["\n"]);
    expect(read("<w:noBreakHyphen/>", "alt")).toEqual(["-"]);
    expect(read('<w:sym w:font="Symbol" w:char="F02D"/>', "alt")).toEqual(["-"]);
    expect(read('<w:sym w:font="Wingdings" w:char="F04A"/>', "😊")).toEqual(["😊"]);
    expect(read("<w:t/>", "alt")).toEqual(["alt"]);
    expect(read('<w:t xml:space="preserve"></w:t>', "alt")).toEqual(["alt"]);
  });

  it("reads a file whose tags never close in time that grows with its length, not with its square", () => {
    const start = performance.now();
    expect(blocksOf("<w:p ".repeat(50_000))).toEqual([]);
    expect(blocksOf("<w:txbxContent ".repeat(50_000))).toEqual([]);
    expect(performance.now() - start).toBeLessThan(2_000);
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

import { describe, expect, it } from "vitest";
import { type AgentCommand, runAgentCommand } from "../src/agent";
import { filledRange } from "../src/cell-range";

/** A runBuilder that keeps the script and answers with the given value. */
const answering = (value: unknown) => {
  const scripts: string[] = [];
  return {
    scripts,
    run: async (script: string) => {
      scripts.push(script);
      return value;
    },
  };
};

/** Niemand anderes schreibt in der Tabelle. */
const free = async () => "Preise";

/** Die Suche mit so vielen Treffern, von denen sich so viele ersetzen lassen (sonst alle). */
const searching = ({
  matches,
  replaced = matches,
  calls = [],
}: {
  matches: number;
  replaced?: number;
  calls?: string[];
}) => ({
  find: () => matches,
  count: (query: { text: string }) => {
    calls.push(`count ${query.text}`);
    return matches;
  },
  replace: () => false,
  replaceAll: () => {},
  replaceCounted: async (_query: unknown, replacement: string) => {
    calls.push(`replaceAll ${replacement}`);
    return replaced;
  },
  isWaiting: () => false,
  end: () => calls.push("end"),
});

describe("jobs for the open editor", () => {
  it("numbers the elements of a text document", async () => {
    const engine = answering([
      { type: "paragraph", text: "Angebot", style: "Heading 1" },
      { type: "paragraph", text: "", style: "Normal" },
      { type: "table", rows: 3 },
    ]);
    expect(await runAgentCommand({ runBuilder: engine.run }, "word", { type: "outline" })).toEqual({
      ok: true,
      text: "1. [Heading 1] Angebot\n2. (leer)\n3. [Tabelle, 3 Zeilen]",
    });
    // A function around the script, so it may return.
    expect(engine.scripts[0]).toMatch(/^\(function \(\) \{\n[\s\S]*Api\.GetDocument\(\)[\s\S]*\}\)\(\);$/);
  });

  it("replaces with the search bar's commands and counts the matches", async () => {
    const calls: string[] = [];
    const search = (matches: number) => searching({ matches, calls });
    const command: AgentCommand = { type: "replaceText", search: "Alt", replace: "Neu", matchCase: true };
    const builder = answering(undefined);
    expect(await runAgentCommand({ runBuilder: builder.run, search: search(2) }, "word", command)).toEqual({
      ok: true,
      text: "2-mal ersetzt.",
    });
    expect(calls).toEqual(["count Alt", "replaceAll Neu", "end"]);
    expect(builder.scripts).toEqual([]);
    expect(
      (await runAgentCommand({ runBuilder: builder.run, search: search(0) }, "word", command)).text,
    ).toContain("nichts ersetzt");
  });

  it("hands its input to the script as a literal", async () => {
    const engine = answering({ inserted: 1, at: 1 });
    const command: AgentCommand = {
      type: "insertContent",
      blocks: [{ kind: "paragraph", level: 0, runs: [{ text: 'Firma "X"' }] }],
      position: "end",
    };
    await runAgentCommand({ runBuilder: engine.run }, "word", command);
    expect(engine.scripts[0]).toContain(`const input = ${JSON.stringify(command)};`);
  });

  it("says where an insert cannot go", async () => {
    const command: AgentCommand = {
      type: "insertContent",
      blocks: [{ kind: "paragraph", level: 0, runs: [{ text: "x" }] }],
      position: { after: 99 },
    };
    expect(await runAgentCommand({ runBuilder: answering({ error: 4 }).run }, "word", command)).toEqual({
      ok: false,
      text: "Diese Stelle gibt es nicht: Das Dokument hat 4 Elemente (outline).",
    });
  });

  it("fills a range of a sheet from its top left cell", async () => {
    expect(filledRange("B2", [[1, 2, 3], [4]])).toBe("B2:D3");
    expect(filledRange("Z9:AA10", [["a", "b"]])).toBe("Z9:AA9");
    const engine = answering({ sheet: "Preise", range: "A1:B1" });
    const result = await runAgentCommand({ runBuilder: engine.run, lockCells: free }, "cell", {
      type: "setCells",
      range: "A1",
      values: [[1, "=A1*2"]],
    });
    expect(result).toEqual({ ok: true, text: "A1:B1 auf Blatt „Preise“ gesetzt." });
    expect(engine.scripts[0]).toContain('"target":"A1:B1"');
    // Das Blatt, auf dem gesperrt ist, nicht das, das dann gerade aktiv ist.
    expect(engine.scripts[0]).toContain('"sheet":"Preise"');
  });

  it("refuses what an editor cannot do, and reports what the engine threw", async () => {
    const engine = answering(undefined);
    expect(
      await runAgentCommand({ runBuilder: engine.run }, "slide", {
        type: "replaceText",
        search: "a",
        replace: "b",
        matchCase: true,
      }),
    ).toMatchObject({ ok: false });
    expect(engine.scripts).toEqual([]);
    const failing = async () => {
      throw new Error("kaputt");
    };
    expect(await runAgentCommand({ runBuilder: failing }, "word", { type: "outline" })).toEqual({
      ok: false,
      text: "Der Auftrag ist gescheitert: kaputt",
    });
  });

  it.each([
    ["word", { type: "outline" }],
    ["cell", { type: "outline" }],
    ["slide", { type: "outline" }],
    ["word", { type: "insertContent", blocks: [], position: "end" }],
    ["cell", { type: "setCells", range: "A1", values: [[1]] }],
  ] as const)("says that the %s engine did nothing when it answers nothing: %o", async (editor, command) => {
    const answer = await runAgentCommand(
      { runBuilder: answering(undefined).run, lockCells: free },
      editor,
      command as unknown as AgentCommand,
    );
    expect(answer).toMatchObject({ ok: false, text: expect.stringContaining("nichts geändert") });
  });

  it("reports what the script threw, caught inside so that the engine finishes its action", async () => {
    let script = "";
    const runBuilder = async (text: string) => {
      script = text;
      return new Function("Api", `return ${text}`)({
        GetPresentation: () => {
          throw new Error("kaputt");
        },
      });
    };
    expect(await runAgentCommand({ runBuilder }, "slide", { type: "outline" })).toEqual({
      ok: false,
      text: "Der Auftrag ist gescheitert: kaputt",
    });
    expect(script).toContain("catch (error)");
  });

  it("counts what was replaced, not what was found", async () => {
    const replace = (matches: number, replaced: number) =>
      runAgentCommand(
        { runBuilder: answering(undefined).run, search: searching({ matches, replaced }) },
        "word",
        { type: "replaceText", search: "Alt", replace: "Neu", matchCase: true },
      );
    expect(await replace(3, 2)).toMatchObject({
      ok: true,
      text: expect.stringMatching(/^2 von 3 Treffern ersetzt\./),
    });
    expect(await replace(3, 0)).toMatchObject({
      ok: false,
      text: expect.stringContaining("nichts geändert"),
    });
  });

  it.each(["ZZZ1", "XFE5", "A0", "A9999999"])("refuses %s, which no sheet has", async (range) => {
    const engine = answering({ sheet: "Preise", range });
    expect(
      await runAgentCommand({ runBuilder: engine.run, lockCells: free }, "cell", {
        type: "setCells",
        range,
        values: [[1]],
      }),
    ).toMatchObject({ ok: false, text: expect.stringContaining("XFD1048576") });
    expect(engine.scripts).toEqual([]);
  });

  it("asks for the cells it fills and leaves them alone when someone has one of them", async () => {
    const engine = answering({ sheet: "Preise", range: "B2:C2" });
    const asked: unknown[] = [];
    const lockCells = async (sheet: string | undefined, range: string) => {
      asked.push([sheet, range]);
      return null;
    };
    const command: AgentCommand = { type: "setCells", sheet: "Preise", range: "B2", values: [[1, 2]] };
    expect(await runAgentCommand({ runBuilder: engine.run, lockCells }, "cell", command)).toMatchObject({
      ok: false,
      text: expect.stringMatching(/^B2:C2 ließ sich nicht sperren.*nichts geändert\./),
    });
    expect(asked).toEqual([["Preise", "B2:C2"]]);
    expect(engine.scripts).toEqual([]);
  });

  it("refuses values that reach beyond the sheet, and takes its last cell", async () => {
    const engine = answering({ sheet: "Preise", range: "XFD1048576:XFD1048576" });
    const set = (values: number[][]) =>
      runAgentCommand({ runBuilder: engine.run, lockCells: free }, "cell", {
        type: "setCells",
        range: "XFD1048576",
        values,
      });
    expect(await set([[1, 2]])).toMatchObject({ ok: false });
    expect(await set([[1], [2]])).toMatchObject({ ok: false });
    expect(await set([[1]])).toMatchObject({ ok: true });
  });

  it.each([
    [
      { error: "formula", row: 1, column: 27, formula: "=1+", separator: "," },
      /„=1\+“ in AB2 .*nichts geändert.*„,“/,
    ],
    [{ error: "merged", row: 1, column: 27 }, /^AB2 .*verbunden.*nichts geändert/],
  ])("names the cell the sheet did not take: %o", async (value, text) => {
    expect(
      await runAgentCommand({ runBuilder: answering(value).run, lockCells: free }, "cell", {
        type: "setCells",
        range: "AA2",
        values: [["x", "=1+"]],
      }),
    ).toMatchObject({ ok: false, text: expect.stringMatching(text) });
  });

  it.each([
    ["^p", "^^p"],
    ["Ende.^p", "Ende.^^p"],
    ["^^p", "^^^^p"],
    ["2^", "2^^"],
    ["Name:\t^t", "Name:^t^^t"],
    ["a\nb\r\nc\rd", "a^lb^lc^ld"],
  ])("takes %j as it is written, not as a sign of the engine", async (written, forEngine) => {
    const calls: string[] = [];
    const replace = (search: string, text: string, matches: number) =>
      runAgentCommand(
        { runBuilder: answering(undefined).run, search: searching({ matches, calls }) },
        "word",
        { type: "replaceText", search, replace: text, matchCase: true },
      );
    expect(await replace(written, "x", 1)).toMatchObject({ ok: true });
    expect(await replace("x", written, 1)).toMatchObject({ ok: true });
    expect(calls).toEqual([
      `count ${forEngine}`,
      "replaceAll x",
      "end",
      "count x",
      `replaceAll ${forEngine}`,
      "end",
    ]);
    // Die Antwort nennt den Text des Assistenten.
    expect((await replace(written, "x", 0)).text).toContain(`„${written}“ kommt im Dokument nicht vor`);
  });
});

import { describe, expect, it } from "vitest";
import type { SearchSettings } from "../src/engine-types";
import {
  createHeaderFooterCommands,
  type HeaderFooterApi,
  searchOnFromHiddenHeaderFooter,
} from "../src/header-footer";

const recording = () => {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const api: HeaderFooterApi = {
    getCurrentPage: () => 2,
    GoToHeader: record("GoToHeader"),
    GoToFooter: record("GoToFooter"),
    asc_RemoveHeader: record("asc_RemoveHeader"),
    asc_RemoveFooter: record("asc_RemoveFooter"),
    asc_CancelHdrFtrEditing: record("asc_CancelHdrFtrEditing"),
    put_PageNum: record("put_PageNum"),
    asc_AddPageCount: record("asc_AddPageCount"),
  };
  return { calls, commands: createHeaderFooterCommands(api, record("focus")) };
};

describe("headers, footers and page numbers", () => {
  it("edits and removes the header or footer of the current page", () => {
    const { calls, commands } = recording();
    commands.edit("header");
    commands.edit("footer");
    commands.remove("footer");
    commands.close();
    expect(calls).toEqual([
      ["GoToHeader", 2],
      ["focus"],
      ["GoToFooter", 2],
      ["focus"],
      ["asc_RemoveFooter", 2],
      ["asc_CancelHdrFtrEditing"],
      ["focus"],
    ]);
  });

  it("puts page numbers where web-apps puts them", () => {
    const { calls, commands } = recording();
    commands.insertPageNumber({ in: "footer", align: "center" });
    commands.insertPageNumber({ in: "header", align: "right" });
    commands.insertPageNumber();
    commands.insertPageCount();
    expect(calls).toEqual([
      ["put_PageNum", 2, 2],
      ["put_PageNum", 1, 0],
      ["put_PageNum", -1],
      ["asc_AddPageCount"],
    ]);
  });
});

describe("the search after a match in a header", () => {
  const search = (current: "header" | "text" | null, isReaderMode: boolean) => {
    const calls: string[] = [];
    const elements = {
      3: { Parent: { IsHdrFtr: () => true } },
      4: { Parent: { IsHdrFtr: () => false } },
    };
    const api = {
      asc_findText: (_settings: SearchSettings, _isNext: boolean) => {
        calls.push("find");
        return 2;
      },
      WordControl: {
        IsReaderMode: () => isReaderMode,
        m_oLogicDocument: {
          SearchEngine: { Elements: elements, CurId: current ? { header: 3, text: 4 }[current] : -1 },
          SelectSearchElement: (id: string | number) => calls.push(`select ${id}`),
        },
      },
    };
    searchOnFromHiddenHeaderFooter(api);
    expect(api.asc_findText({} as never, true)).toBe(2);
    return calls;
  };

  it("goes on from there in the mobile view, which took the cursor out", () => {
    expect(search("header", true)).toEqual(["select 3", "find"]);
  });

  it("goes on from the cursor everywhere else", () => {
    expect(search("header", false)).toEqual(["find"]);
    expect(search("text", true)).toEqual(["find"]);
    expect(search(null, true)).toEqual(["find"]);
  });
});

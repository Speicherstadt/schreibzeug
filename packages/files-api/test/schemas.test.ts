import { describe, expect, it } from "vitest";
import {
  API_MESSAGES,
  apiError,
  apiErrorSchema,
  copyMarkOf,
  copyName,
  nodeNameSchema,
  numberedName,
  readSessionSave,
  sessionSaveHeader,
  sessionSaveHeaders,
  sessionSaveOf,
  transferFolderName,
  updateNodeSchema,
} from "../src";

describe("nodeNameSchema", () => {
  it("accepts ordinary names and trims them", () => {
    expect(nodeNameSchema.parse("  Übersicht 2026 (Entwurf).docx ")).toBe("Übersicht 2026 (Entwurf).docx");
  });

  it.each([
    "",
    "   ",
    ".",
    "..",
    "a/b",
    "a\\b",
    "a:b",
    "a*b",
    "a?b",
    'a"b',
    "a<b",
    "a|b",
    "a\u0000b",
    "x".repeat(256),
  ])("rejects %j", (name) => {
    expect(nodeNameSchema.safeParse(name).success).toBe(false);
  });
});

describe("updateNodeSchema", () => {
  it("needs a name or a new folder", () => {
    expect(updateNodeSchema.safeParse({}).success).toBe(false);
    expect(updateNodeSchema.safeParse({ parentId: null }).success).toBe(true);
    expect(updateNodeSchema.safeParse({ name: "Neu" }).success).toBe(true);
  });
});

describe("copyName", () => {
  it("marks the copy before the extension", () => {
    expect(copyName("Bericht.docx", 1)).toBe("Bericht (Kopie).docx");
    expect(copyName("Bericht.docx", 2)).toBe("Bericht (Kopie 2).docx");
    expect(copyName("Notizen", 1)).toBe("Notizen (Kopie)");
  });

  it("shortens the base of a long name, so the copy's name is still one", () => {
    const name = copyName(`${"a".repeat(250)}.docx`, 12);
    expect(name).toBe(`${"a".repeat(239)} (Kopie 12).docx`);
    expect(name).toHaveLength(255);
    expect(nodeNameSchema.safeParse(name).success).toBe(true);
    expect(copyName(`a.${"x".repeat(253)}`, 1)).toBe(`a.${"x".repeat(245)} (Kopie)`);
    expect(copyName(`${"😀".repeat(125)}x.docx`, 1)).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it("takes the word for the copy it is given", () => {
    expect(copyName("Report.docx", 1, "Copy")).toBe("Report (Copy).docx");
    expect(copyName("Report.docx", 3, "Copy")).toBe("Report (Copy 3).docx");
  });
});

describe("copyMarkOf", () => {
  it("names a copy in English for a client that asks for English, otherwise in German", () => {
    expect(copyMarkOf("en")).toBe("Copy");
    expect(copyMarkOf("en-US,en;q=0.9")).toBe("Copy");
    expect(copyMarkOf("de-DE,en;q=0.5")).toBe("Kopie");
    expect(copyMarkOf("fr")).toBe("Kopie");
    expect(copyMarkOf(undefined)).toBe("Kopie");
  });
});

describe("apiError", () => {
  it("carries the code and the server's words for it", () => {
    expect(apiError("name_taken", "name_taken")).toEqual({
      kind: "name_taken",
      code: "name_taken",
      message: API_MESSAGES.name_taken,
    });
  });

  it("has words for every code", () => {
    for (const message of Object.values(API_MESSAGES)) expect(message.trim()).not.toBe("");
  });

  it("reads an error with a code the client does not know yet, and one without a code", () => {
    const newer = { error: { kind: "invalid", code: "from_a_newer_server", message: "Neu." } };
    expect(apiErrorSchema.parse(newer)).toEqual(newer);
    expect(apiErrorSchema.parse({ error: { kind: "invalid", message: "Alt." } }).error.code).toBeUndefined();
  });
});

describe("numberedName", () => {
  it("keeps the name the first time, then numbers it before the extension", () => {
    expect(numberedName("Bericht.docx", 1)).toBe("Bericht.docx");
    expect(numberedName("Bericht.docx", 2)).toBe("Bericht (2).docx");
    expect(numberedName("Notizen", 3)).toBe("Notizen (3)");
  });

  it("shortens the base of a long name, so the numbered name is still one", () => {
    const name = numberedName(`${"a".repeat(250)}.docx`, 2);
    expect(name).toBe(`${"a".repeat(246)} (2).docx`);
    expect(nodeNameSchema.safeParse(name).success).toBe(true);
  });
});

describe("the header of a save from a shared session", () => {
  const key = "1f0c3b8e-7d2a-4c55-9e61-2b7d4a9c0e13";

  it("names the session by its version and key, and how much of its log the save holds", () => {
    expect(sessionSaveHeader({ baseVersion: 5, index: 40, key })).toBe(`5:40:${key}`);
    expect(sessionSaveOf(`5:40:${key}`)).toEqual({ baseVersion: 5, index: 40, key });
  });

  it("names how often the log was cut in a header of its own, which an older server passes over", () => {
    const save = { baseVersion: 5, index: 40, key, cuts: 0 };
    const headers = {
      "x-schreibzeug-session-save": `5:40:${key}`,
      "x-schreibzeug-session-cuts": "0",
    };
    expect(sessionSaveHeaders(save)).toEqual(headers);
    expect(readSessionSave((name) => headers[name as keyof typeof headers])).toEqual(save);
    expect(sessionSaveOf(`5:40:${key}`, { cuts: "x" })).toEqual({ baseVersion: 5, index: 40, key });
    expect(sessionSaveOf(undefined, { cuts: "2" })).toBeNull();
  });

  it("reads the header of an editor from before sessions had a key", () => {
    expect(sessionSaveOf("5:40")).toEqual({ baseVersion: 5, index: 40 });
    expect(sessionSaveHeader({ baseVersion: 5, index: 40 })).toBe("5:40");
  });

  it("takes who saves from a header of its own, which an older server passes over", () => {
    const member = "0b6e1c52-3f0d-4c8e-a1f4-5d2c7b9e8a10";
    expect(sessionSaveOf(`5:40:${key}`, { member })).toEqual({ baseVersion: 5, index: 40, key, member });
    expect(sessionSaveOf(`5:40:${key}`, { member: "x y" })).toEqual({ baseVersion: 5, index: 40, key });
    expect(sessionSaveOf(undefined, { member })).toBeNull();
    expect(sessionSaveHeaders({ baseVersion: 5, index: 40, key, member })).toEqual({
      "x-schreibzeug-session-save": `5:40:${key}`,
      "x-schreibzeug-session-member": member,
    });
    expect(sessionSaveHeaders({ baseVersion: 5, index: 40, key })).toEqual({
      "x-schreibzeug-session-save": `5:40:${key}`,
    });
  });

  it("reads both headers back from a request", () => {
    const save = { baseVersion: 5, index: 40, key, member: "0b6e1c52-3f0d-4c8e-a1f4-5d2c7b9e8a10" };
    const request = new Headers(sessionSaveHeaders(save));
    expect(readSessionSave((name) => request.get(name) ?? undefined)).toEqual(save);
  });

  it.each([undefined, "", "5", "5:", "a:1", "5:40:", "5:40:KEY", `5:40:${key}:x`, `5:40:${"a".repeat(65)}`])(
    "takes %j for a save from outside a session",
    (header) => {
      expect(sessionSaveOf(header)).toBeNull();
    },
  );
});

describe("transferFolderName", () => {
  it("makes a valid folder name out of any account name", () => {
    expect(transferFolderName("Anna Berger", "de")).toBe("Dateien von Anna Berger");
    expect(transferFolderName("Anna Berger", "en-US,en")).toBe("Files of Anna Berger");
    expect(transferFolderName("", undefined)).toBe("Dateien von");
    for (const name of ['a/b\\c:d*e?f"g<h>i|j\u0007', "𝒜".repeat(300), "  "]) {
      const folder = transferFolderName(name, undefined);
      expect(nodeNameSchema.parse(folder)).toBe(folder);
      expect(folder).not.toMatch(/\p{Cs}/u);
    }
  });
});

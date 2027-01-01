import { describe, expect, it } from "vitest";
import { createTextDrafts, type UnsavedText } from "./text-drafts";

const draft: UnsavedText & { userId: string; fileId: string } = {
  text: "nur hier",
  form: { encoding: "utf-8", bom: false, lineEnding: "lf" },
  bases: ["alt", "verloren"],
  userId: "anna",
  fileId: "notiz",
};

/** Der `sessionStorage` eines Tabs; `full` nimmt nichts an. */
const tabStorage = ({ full = false } = {}) => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error("QuotaExceededError");
      values.set(key, value);
    },
    removeItem: (key: string) => void values.delete(key),
  } as unknown as Storage;
  return { values, storage: () => storage };
};

describe("createTextDrafts", () => {
  it("gibt den Text demselben Konto einmal zurück und legt dafür nichts im Browser ab", () => {
    const { values, storage } = tabStorage();
    const drafts = createTextDrafts(storage);
    drafts.keep(draft);
    expect(values.size).toBe(0);
    drafts.keepOnlyFor("anna");
    expect(drafts.take("andere")).toBeNull();
    expect(drafts.take("notiz")).toMatchObject({ text: "nur hier", bases: ["alt", "verloren"] });
    expect(drafts.take("notiz")).toBeNull();
    expect(drafts.isWaiting()).toBe(false);
  });

  it("verwirft ihn, sobald sich jemand anderes anmeldet", () => {
    const drafts = createTextDrafts(tabStorage().storage);
    drafts.keep(draft);
    drafts.keepOnlyFor("ben");
    drafts.keepOnlyFor("anna");
    expect(drafts.take("notiz")).toBeNull();
  });

  it("trägt ihn über das Neuladen der Seite und löscht ihn dann im Browser, auch bei jemand anderem", async () => {
    for (const [userId, text] of [
      ["anna", "nur hier"],
      ["ben", undefined],
    ] as const) {
      const { values, storage } = tabStorage();
      const before = createTextDrafts(storage);
      before.keep(draft);
      await before.across(async () => {});
      expect(before.isWaiting()).toBe(false);
      expect(values.size).toBe(1);
      const after = createTextDrafts(storage);
      after.keepOnlyFor(userId);
      expect(values.size).toBe(0);
      expect(after.take("notiz")?.text).toBe(text);
    }
  });

  it("behält ihn, wenn der Weg zum anderen Dienst scheitert, und löscht ihn im Browser", async () => {
    const { values, storage } = tabStorage();
    const drafts = createTextDrafts(storage);
    drafts.keep(draft);
    await expect(drafts.across(() => Promise.reject(new Error("weg")))).rejects.toThrow("weg");
    expect(values.size).toBe(0);
    expect(drafts.isWaiting()).toBe(true);
  });

  it("wartet weiter, damit die Seite vor dem Verlassen warnt, wenn der Browser nichts annimmt", async () => {
    const drafts = createTextDrafts(tabStorage({ full: true }).storage);
    drafts.keep(draft);
    await drafts.across(async () => {});
    expect(drafts.isWaiting()).toBe(true);
  });
});

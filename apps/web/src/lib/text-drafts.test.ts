import { describe, expect, it, vi } from "vitest";
import { createTextDrafts, type UnsavedText } from "./text-drafts";

const draft: UnsavedText & { userId: string; fileId: string; name: string } = {
  text: "nur hier",
  form: { encoding: "utf-8", bom: false, lineEnding: "lf" },
  bases: ["alt", "verloren"],
  userId: "anna",
  fileId: "notiz",
  name: "Notiz.txt",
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

/** Geht den Weg und kommt zurück, sobald die Seite geht: Sein Versprechen endet nur, wenn er scheitert. */
const leaves = (across: (go: () => void) => Promise<never>) =>
  new Promise<void>((resolve, reject) => {
    across(resolve).catch(reject);
  });

describe("createTextDrafts", () => {
  it("gibt den Text demselben Konto zurück, bis der Editor ihn hat, und legt dafür nichts im Browser ab", () => {
    const { values, storage } = tabStorage();
    const drafts = createTextDrafts(storage);
    drafts.keep(draft);
    expect(values.size).toBe(0);
    drafts.keepOnlyFor("anna");
    expect(drafts.read("andere")).toBeNull();
    expect(drafts.read("notiz")).toMatchObject({ text: "nur hier", bases: ["alt", "verloren"] });
    expect(drafts.isWaiting()).toBe(true);
    drafts.drop("notiz");
    expect(drafts.read("notiz")).toBeNull();
    expect(drafts.isWaiting()).toBe(false);
  });

  it("verwirft ihn, sobald sich jemand anderes anmeldet", () => {
    const drafts = createTextDrafts(tabStorage().storage);
    drafts.keep(draft);
    drafts.keepOnlyFor("ben");
    drafts.keepOnlyFor("anna");
    expect(drafts.read("notiz")).toBeNull();
  });

  it("trägt ihn über das Neuladen der Seite und löscht ihn dann im Browser, auch bei jemand anderem", async () => {
    for (const [userId, text] of [
      ["anna", "nur hier"],
      ["ben", undefined],
    ] as const) {
      const { values, storage } = tabStorage();
      const before = createTextDrafts(storage);
      before.keep(draft);
      await leaves((go) => before.across(async () => go));
      expect(before.isWaiting()).toBe(false);
      expect(values.size).toBe(1);
      const after = createTextDrafts(storage);
      after.keepOnlyFor(userId);
      expect(values.size).toBe(0);
      expect(after.read("notiz")?.text).toBe(text);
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

  it("ist auf dem Weg zum anderen Dienst noch in diesem Fenster, ohne dass der Browser davor warnt (#762)", async () => {
    const drafts = createTextDrafts(tabStorage().storage);
    const isHere = () => [drafts.isInWindow(), drafts.isWaiting(), drafts.fileName()];
    drafts.keep(draft);
    expect(isHere()).toEqual([true, true, "Notiz.txt"]);
    await leaves((go) => drafts.across(async () => go));
    expect(isHere()).toEqual([true, false, "Notiz.txt"]);
    drafts.forget();
    expect(isHere()).toEqual([false, false, null]);
  });

  it("wartet weiter, damit die Seite vor dem Verlassen warnt, wenn der Browser nichts annimmt", async () => {
    const drafts = createTextDrafts(tabStorage({ full: true }).storage);
    drafts.keep(draft);
    await leaves((go) => drafts.across(async () => go));
    expect(drafts.isWaiting()).toBe(true);
  });

  it("verlässt die Seite erst, wenn die Frage nach dem Fenster beantwortet ist", async () => {
    const drafts = createTextDrafts(tabStorage().storage);
    drafts.keep(draft);
    const go = vi.fn();
    const release = drafts.hold();
    void drafts.across(async () => go);
    await new Promise((resolve) => setTimeout(resolve));
    expect(go).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(go).toHaveBeenCalledTimes(1));
  });

  it("hält auch eine Seite auf, die schon geht; nach der Antwort beginnt der Weg von vorn", async () => {
    const stop = vi.fn();
    const drafts = createTextDrafts(tabStorage().storage, { stop, reload: vi.fn() });
    drafts.keep(draft);
    drafts.hold()();
    expect(stop).not.toHaveBeenCalled();
    const went: string[] = [];
    const prepare = vi
      .fn<() => Promise<() => void>>()
      .mockResolvedValueOnce(() => void went.push("erster"))
      .mockResolvedValueOnce(() => void went.push("zweiter"))
      .mockRejectedValueOnce(new Error("weg"));
    const failed = drafts.across(prepare).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(went).toEqual(["erster"]));
    const release = drafts.hold();
    expect(stop).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve));
    expect(went).toEqual(["erster"]);
    release();
    await vi.waitFor(() => expect(went).toEqual(["erster", "zweiter"]));
    expect(drafts.isWaiting()).toBe(false);
    // Kommt beim nächsten Mal kein Weg mehr zurück, erfährt es, wer ihn gehen wollte, und der Text wartet wieder hier.
    drafts.hold()();
    expect(await failed).toBe("weg");
    expect(drafts.isWaiting()).toBe(true);
    drafts.hold()();
    expect(prepare).toHaveBeenCalledTimes(3);
  });

  it("lädt die Seite neu, wenn sie vom anderen Dienst mit „Zurück“ so wiederkommt, wie sie ging", async () => {
    const reload = vi.fn();
    const drafts = createTextDrafts(tabStorage().storage, { stop: vi.fn(), reload });
    const show = (persisted: boolean) =>
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    show(true);
    await leaves((go) => drafts.across(async () => go));
    show(false);
    expect(reload).not.toHaveBeenCalled();
    show(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("nennt die Datei, solange es nur eine ist, und meldet jede Änderung", () => {
    const drafts = createTextDrafts(tabStorage().storage);
    const seen: (string | null)[] = [];
    const stop = drafts.subscribe(() => seen.push(drafts.fileName()));
    drafts.keep(draft);
    drafts.keep({ ...draft, fileId: "plan", name: "Plan.md" });
    drafts.drop("notiz");
    drafts.forget();
    expect(seen.filter((name, index) => name !== seen[index - 1])).toEqual([
      "Notiz.txt",
      null,
      "Plan.md",
      null,
    ]);
    stop();
    seen.length = 0;
    drafts.keep(draft);
    expect(seen).toEqual([]);
  });
});

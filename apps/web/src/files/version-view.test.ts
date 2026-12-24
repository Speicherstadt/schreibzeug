import { describe, expect, it } from "vitest";
import { authorLabel, versionParamOf } from "./version-view";

describe("versionParamOf", () => {
  it("reads the version a link opens", () => {
    expect(versionParamOf("?version=12")).toBe(12);
    expect(versionParamOf("?embedded=kontext&version=3")).toBe(3);
  });

  it("has none for a missing or broken number: the newest version opens", () => {
    for (const search of ["", "?version=", "?version=0", "?version=-1", "?version=1.5", "?version=zwei"])
      expect(versionParamOf(search)).toBeUndefined();
  });
});

describe("authorLabel", () => {
  it("names who saved, and says when it was with an access token", () => {
    expect(authorLabel({ name: "Emil", token: false })).toBe("Emil");
    expect(authorLabel({ name: "Emil", token: true })).toBe("Emil über Zugangsschlüssel");
  });

  it("says that someone saved who no longer has the file, without the name", () => {
    expect(authorLabel({ token: false })).toBe("Jemand ohne Zugriff");
    expect(authorLabel({ token: true })).toBe("Jemand ohne Zugriff über Zugangsschlüssel");
  });

  it("says that the account is gone, not that it lost access", () => {
    expect(authorLabel({ deleted: true, token: false })).toBe("Gelöschtes Konto");
    expect(authorLabel({ deleted: true, token: true })).toBe("Gelöschtes Konto über Zugangsschlüssel");
  });

  it("has nothing for versions from before authors were recorded", () => {
    expect(authorLabel(undefined)).toBeNull();
  });
});

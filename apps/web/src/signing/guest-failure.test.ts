import { describe, expect, it } from "vitest";
import type { ApiFailure } from "../api/client";
import { sayToSigner } from "./guest-failure";

/** Was eine Person ohne Konto liest, wenn ihre Unterschrift nicht ankommt (Design-Prüfung zu #269). */

const failure = (status: number, code: string): ApiFailure =>
  Object.assign(new Error("Meldung des Servers"), {
    status,
    error: { kind: "internal" as const, code, message: "Meldung des Servers" },
  });

const KEPT = "Deine Zeichnung bleibt, solange dieses Fenster offen ist; dein Link gilt weiter.";

describe("a signature that did not arrive", () => {
  it("does not send someone without an account to the people who run the server", () => {
    const said = sayToSigner(failure(500, "signing_certificate_expired"));
    expect(said).toBe(
      `Unterschreiben geht gerade nicht. Das liegt nicht an dir. Bitte sag der Person Bescheid, die dich darum gebeten hat. ${KEPT}`,
    );
    expect(said).not.toMatch(/Zertifikat|Verwaltung/);
  });

  it("says that the drawing and the link are still there when the server recorded nothing", () => {
    expect(sayToSigner(failure(502, "no_timestamp"))).toBe(
      `Das Unterschreiben hat gerade nicht geklappt. Bitte versuche es gleich noch einmal. ${KEPT}`,
    );
  });

  it("does not promise a link that no longer holds, or anything about a server it did not reach", () => {
    expect(sayToSigner(failure(404, "signing_link_invalid"))).toBe(
      "Dieser Link zum Unterschreiben gilt nicht (mehr).",
    );
    // Ein 504 des Proxys sagt nicht, ob der Server die Unterschrift noch festgehalten hat.
    expect(sayToSigner(failure(504, "internal"))).not.toContain(KEPT);
    expect(sayToSigner(new TypeError("Failed to fetch"))).not.toContain(KEPT);
  });
});

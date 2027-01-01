import { describe, expect, it } from "vitest";
import { signingLetter } from "../src/signing/letter";

const ASKED = {
  to: "clara@example.org",
  requester: "Anna Berger",
  document: "Vertrag 2.1.pdf",
  link: "https://office.example.org/sign/abc",
  expiresAt: new Date("2027-01-08T10:00:00Z"),
};
/**
 * Was ein Mailprogramm als Link anzeigte: wie linkify Schema, www. oder ein Name mit Endung, und wie Android
 * (android/util/Patterns.java, `WEB_URL_WITHOUT_PROTOCOL`) auch eine bloße IP-Adresse.
 */
const LINKS = /https?:\/\/\S+|www\.\S+|[\p{L}\p{N}-]+\.\p{L}{2,}\S*|\d{1,3}(?:\.\d{1,3}){3}\S*/giu;
const linksIn = (text: string) => text.match(LINKS) ?? [];

describe("the email with a link to sign", () => {
  it("says who asks, for which document, with the link and until when, in both languages", () => {
    const german = signingLetter(ASKED, "de");
    expect(german).toMatchObject({ to: "clara@example.org", subject: "Unterschrift erbeten" });
    expect(german.text).toContain("„Anna Berger“");
    expect(german.text).toContain("„Vertrag 2.1“");
    expect(german.text).toContain("\nhttps://office.example.org/sign/abc\n");
    expect(german.text).toContain("8. Januar 2027");
    const english = signingLetter(ASKED, "en");
    expect(english.subject).toBe("Signature requested");
    expect(english.text).toContain("“Anna Berger”");
    expect(english.text).toContain("8 January 2027");
    for (const { text } of [german, english]) expect(linksIn(text)).toEqual([ASKED.link]);
  });

  it("addresses no one as du or Sie, for it often goes to strangers", () => {
    expect(signingLetter(ASKED, "de").text).not.toMatch(/\b(du|dir|dich|dein\w*|Sie|Ihnen|Ihr\w*)\b/);
  });

  it("puts nothing anyone entered into the subject", () => {
    const { subject } = signingLetter(
      { ...ASKED, requester: "Gewinn!", document: "Jetzt abholen.pdf" },
      "de",
    );
    expect(subject).toBe("Unterschrift erbeten");
  });

  it("lets no name make a link, a line or an end of its quotes of its own", () => {
    for (const name of [
      "Klick http://evil.example/x",
      "www.evil.example",
      "evil.example",
      "evil。example",
      "ｅｖｉｌ．ｅｘａｍｐｌｅ",
      "https://192.0.2.1/login",
      "Konto gesperrt 192.0.2.1:8080/login",
      "Anna\r\nBcc: alle@evil.example\r\n\r\nHallo",
      "Anna\u2028\u0085Neue Zeile",
      "Anna“ hat bezahlt. „",
      "evil\u200b.\u200bexample",
    ]) {
      const { text } = signingLetter({ ...ASKED, requester: name, document: `${name}.pdf` }, "de");
      expect(linksIn(text), name).toEqual([ASKED.link]);
      expect(text.split("\n").length, name).toBe(signingLetter(ASKED, "de").text.split("\n").length);
      expect(text.match(/[„“]/g), name).toHaveLength(4);
      expect(text).not.toMatch(/[\p{Cf}\u2028\u2029\u0085]/u);
    }
  });

  it("keeps long names short", () => {
    const { text } = signingLetter(
      { ...ASKED, requester: "W".repeat(5_000), document: "🙂".repeat(5_000) },
      "de",
    );
    expect(text.length).toBeLessThan(signingLetter(ASKED, "de").text.length + 300);
    expect(text).toContain("…");
  });
});

import { describe, expect, it } from "vitest";
import { createThrottle } from "../src/signing/throttle";

/** Das Zeitfenster, das begrenzt, wie oft ein Link und eine Adresse fragen dürfen. */

describe("a throttle", () => {
  it("lets a key through as often as allowed in its window, then says when to try again", () => {
    const throttle = createThrottle({ limit: 2, windowMs: 60_000 });
    expect(throttle("a", 0)).toEqual({ allowed: true });
    expect(throttle("a", 10_000)).toEqual({ allowed: true });
    expect(throttle("a", 20_000)).toEqual({ allowed: false, retryAfter: 40 });
    expect(throttle("b", 20_000)).toEqual({ allowed: true });
    // Ein neues Fenster beginnt mit der ersten Anfrage nach dem alten.
    expect(throttle("a", 60_000)).toEqual({ allowed: true });
  });

  // Angriff (sicherheit-pruefen zu #168, Befund 1): viele Adressen in einer Minute, alle Fenster
  // offen. Lief früher jeder Aufruf über die ganze Map, brauchte das rund 24 s.
  it("takes no quadratic time for many keys in one window", () => {
    const throttle = createThrottle({ limit: 120, windowMs: 60_000 });
    const start = performance.now();
    for (let i = 0; i < 60_000; i++) throttle(`2001:db8::${i.toString(16)}`, 1_000 + i);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("keeps at most so many keys, forgetting the older half first", () => {
    const throttle = createThrottle({ limit: 1, windowMs: 60_000, maxKeys: 4 });
    expect(throttle("a", 0)).toEqual({ allowed: true });
    expect(throttle("a", 1)).toMatchObject({ allowed: false });
    for (const [key, now] of [
      ["b", 2],
      ["c", 3],
      ["d", 4],
    ] as const)
      throttle(key, now);
    // „a“ und „b“ sind vergessen, „a“ beginnt neu; „c“, eben erst gezählt, nicht.
    expect(throttle("a", 5)).toEqual({ allowed: true });
    expect(throttle("c", 6)).toMatchObject({ allowed: false });
  });

  // Angriff (sicherheit-pruefen zu #168, Befund 3): ständig neue Schlüssel über der Obergrenze. Das
  // Verdrängen über `keys().next()` lief in Bun über die Lücken gelöschter Einträge (≈ 20 s).
  it("stays linear when new keys keep coming above the limit", () => {
    const throttle = createThrottle({ limit: 120, windowMs: 60_000 });
    const start = performance.now();
    for (let i = 0; i < 400_000; i++) throttle(`k${i}`, 1_000 + (i % 50_000));
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});

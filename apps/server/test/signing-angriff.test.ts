import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./harness";

/**
 * Angriffe auf die Routen ohne Konto (`/api/sign/:token`), aus der Sicherheitsprüfung zu #168: Wer
 * viele Adressen hat oder lange Links schickt, kommt an der Drosselung nicht vorbei.
 */

let server: TestServer;
beforeAll(async () => {
  server = await startServer();
});
afterAll(() => server?.stop());

const from = (address: string) => ({ "x-schreibzeug-client-ip": address });

describe("throttling guests", () => {
  // Jeder Anschluss mit IPv6 hat mindestens ein /64 und kann für jede Anfrage eine neue Adresse nehmen.
  it("counts an IPv6 network (/64) as one address", async () => {
    const statuses: number[] = [];
    for (let i = 1; i <= 121; i++) {
      statuses.push(
        (
          await server.app.request(`/api/sign/geraten-${i}`, {
            headers: from(`2001:db8:1:2::${i.toString(16)}`),
          })
        ).status,
      );
    }
    expect(statuses.slice(0, 120).every((status) => status === 404)).toBe(true);
    expect(statuses[120]).toBe(429);
    // Das nächste /64 zählt für sich.
    expect((await server.app.request("/api/sign/geraten", { headers: from("2001:db8:1:3::1") })).status).toBe(
      404,
    );
  });

  it("does not count attempts with a link longer than any link can be", async () => {
    const long = "x".repeat(101);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const response = await server.app.request(`/api/sign/${long}/decline`, {
        method: "POST",
        headers: {
          ...from(`198.51.100.${i}`),
          origin: "http://localhost",
          "content-type": "application/json",
        },
        body: "{}",
      });
      statuses.push(response.status);
    }
    expect(statuses).not.toContain(429);
  });
});

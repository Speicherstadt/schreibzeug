import { describe, expect, it, vi } from "vitest";
import type { RunContext } from "../src/tool";
import { readPdf } from "../src/tools/read";

const ID = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";
const node = {
  id: ID,
  parentId: null,
  kind: "file",
  name: "Brief.pdf",
  mime: "application/pdf",
  size: 1,
  version: 1,
  createdAt: "2027-01-02T10:00:00Z",
  updatedAt: "2027-01-02T10:00:00Z",
  trashedAt: null,
  role: "owner",
};

/** Ein PDF mit einer Seite, dessen Querverweis-Stream `size` Einträge nennt und fünf hat. */
const pdf = (size: number) => {
  const bodies = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n",
  ];
  const starts = [0, 1, 2, 3].map((at) => 9 + bodies.slice(0, at).join("").length);
  const rows = [[0, 0, 0], ...starts.map((at) => [1, at >> 8, at & 255])].flat();
  const text = `%PDF-1.7\n${bodies.join("")}4 0 obj\n<< /Type /XRef /Size ${size} /W [1 2 0] /Root 1 0 R /Length 15 >>\nstream\n${String.fromCharCode(...rows)}\nendstream\nendobj\nstartxref\n${starts[3]}\n%%EOF\n`;
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
};

describe("read_pdf", () => {
  it("reads a PDF that names far more objects than it holds as quickly as any other", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const read = (size: number) => {
      const api = async (path: string) =>
        path.endsWith("/content") ? new Response(pdf(size)) : Response.json(node);
      return readPdf.run({ api, origin: "https://example.org" } as unknown as RunContext, {
        id: ID,
        offset: 0,
      });
    };
    // pdf.js lädt beim ersten Mal seinen Worker.
    const usual = await read(5);
    expect(usual).toMatchObject({ ok: true, value: expect.stringContaining("1 Seiten.") });
    const started = performance.now();
    expect(await read(5_000_000)).toEqual(usual);
    // Sonst waren es mehrere Sekunden.
    expect(performance.now() - started).toBeLessThan(1_500);
  });
});

import { describe, expect, it } from "vitest";
import { converterPath, createConverter, type WorkerLike } from "../src/converter";

type Sent = { id: number; bytes: Uint8Array; from: string; to: string };

const fakeWorker = () => {
  const sent: Sent[] = [];
  let terminated = 0;
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (message) => sent.push(message as Sent),
    terminate: () => {
      terminated += 1;
    },
  };
  const reply = (data: {
    id: number;
    bytes?: Uint8Array;
    media?: Record<string, Uint8Array>;
    error?: string;
  }) => worker.onmessage?.({ data } as MessageEvent);
  return { worker, sent, reply, terminated: () => terminated };
};

describe("converterPath", () => {
  it("points to the worker below the engine root", () => {
    expect(converterPath()).toBe("/engine/frame/x2t/worker.js");
    expect(converterPath("/assets/engine/")).toBe("/assets/engine/frame/x2t/worker.js");
  });
});

describe("createConverter", () => {
  it("starts the worker only when the first conversion is asked for", () => {
    let created = 0;
    createConverter(() => {
      created += 1;
      return fakeWorker().worker;
    });
    expect(created).toBe(0);
  });

  it("sends a copy of the bytes with the formats and resolves with the reply", async () => {
    const fake = fakeWorker();
    const converter = createConverter(() => fake.worker);
    const input = new Uint8Array([1, 2, 3]);

    const result = converter.convert(input, "docx", "bin");
    const [message] = fake.sent;
    expect(message).toMatchObject({ from: "docx", to: "bin" });
    expect(message?.bytes).toEqual(input);
    expect(message?.bytes).not.toBe(input);

    fake.reply({
      id: message?.id ?? 0,
      bytes: new Uint8Array([9]),
      media: { "image1.png": new Uint8Array([7]) },
    });
    await expect(result).resolves.toEqual({
      bytes: new Uint8Array([9]),
      media: { "image1.png": new Uint8Array([7]) },
    });
  });

  it("tells the worker a CSV file's delimiter, and nothing for other files", () => {
    const fake = fakeWorker();
    const converter = createConverter(() => fake.worker);
    void converter.convert(new Uint8Array([1]), "csv", "xlsx", {}, 2);
    void converter.convert(new Uint8Array([1]), "docx", "bin");
    expect(fake.sent[0]).toMatchObject({ from: "csv", to: "xlsx", csvDelimiter: 2 });
    expect(fake.sent[1]).not.toHaveProperty("csvDelimiter");
  });

  it("sends an edited PDF as the original with a copy of the editor's changes", async () => {
    const fake = fakeWorker();
    const converter = createConverter(() => fake.worker);
    const original = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const changes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2]);

    const result = converter.applyPdfChanges(original, changes, { "image1.png": new Uint8Array([7]) });
    const [message] = fake.sent as (Sent & { changes: Uint8Array; media: unknown })[];
    expect(message).toMatchObject({ from: "pdf", to: "pdf", media: { "image1.png": new Uint8Array([7]) } });
    expect(message?.bytes).toEqual(original);
    expect(message?.changes).toEqual(changes);
    expect(message?.changes).not.toBe(changes);

    fake.reply({ id: message?.id ?? 0, bytes: new Uint8Array([9, 9]) });
    await expect(result).resolves.toEqual(new Uint8Array([9, 9]));
  });

  it("matches replies to their requests", async () => {
    const fake = fakeWorker();
    const converter = createConverter(() => fake.worker);
    const first = converter.convert(new Uint8Array([1]), "docx", "bin");
    const second = converter.convert(new Uint8Array([2]), "bin", "docx");

    fake.reply({ id: fake.sent[1]?.id ?? 0, bytes: new Uint8Array([22]) });
    fake.reply({ id: fake.sent[0]?.id ?? 0, bytes: new Uint8Array([11]) });

    await expect(first).resolves.toEqual({ bytes: new Uint8Array([11]), media: {} });
    await expect(second).resolves.toEqual({ bytes: new Uint8Array([22]), media: {} });
  });

  it("rejects with the worker's error", async () => {
    const fake = fakeWorker();
    const converter = createConverter(() => fake.worker);
    const result = converter.convert(new Uint8Array([1]), "docx", "bin");
    fake.reply({ id: fake.sent[0]?.id ?? 0, error: "x2t could not convert docx to bin (code 89)" });
    await expect(result).rejects.toThrow("code 89");
  });

  /** A converter whose workers the test plays, in the order they are started. */
  const withWorkers = () => {
    const fakes: ReturnType<typeof fakeWorker>[] = [];
    const converter = createConverter(() => {
      const fake = fakeWorker();
      fakes.push(fake);
      return fake.worker;
    });
    return { fakes, converter };
  };

  // An abort leaves x2t damaged: after some ten to thirty of them in one worker saving fails (docs/engine.md).
  it("starts a new worker after an error", async () => {
    const { fakes, converter } = withWorkers();
    const failing = converter.convert(new Uint8Array([1]), "bin", "docx");
    fakes[0]?.reply({ id: fakes[0].sent[0]?.id ?? 0, error: "x2t stopped (Aborted)" });
    await expect(failing).rejects.toThrow("Aborted");
    expect(fakes[0]?.terminated()).toBe(1);

    const next = converter.convert(new Uint8Array([2]), "bin", "docx");
    fakes[1]?.reply({ id: fakes[1].sent[0]?.id ?? 0, bytes: new Uint8Array([9]) });
    await expect(next).resolves.toMatchObject({ bytes: new Uint8Array([9]) });
    expect(fakes[1]?.terminated()).toBe(0);
  });

  it("lets a worker answer what it was asked before the error, then stops it", async () => {
    const { fakes, converter } = withWorkers();
    const failing = converter.convert(new Uint8Array([1]), "bin", "docx");
    const waiting = converter.convert(new Uint8Array([2]), "bin", "docx");
    const [first, second] = fakes[0]?.sent ?? [];
    fakes[0]?.reply({ id: first?.id ?? 0, error: "x2t stopped (Aborted)" });
    await expect(failing).rejects.toThrow("Aborted");
    expect(fakes[0]?.terminated()).toBe(0);
    fakes[0]?.reply({ id: second?.id ?? 0, bytes: new Uint8Array([22]) });
    await expect(waiting).resolves.toMatchObject({ bytes: new Uint8Array([22]) });
    expect(fakes[0]?.terminated()).toBe(1);
  });

  it("stops a worker that still answers after an error too when it is closed", async () => {
    const { fakes, converter } = withWorkers();
    const failing = converter.convert(new Uint8Array([1]), "bin", "docx");
    const waiting = converter.convert(new Uint8Array([2]), "bin", "docx");
    fakes[0]?.reply({ id: fakes[0].sent[0]?.id ?? 0, error: "x2t stopped (Aborted)" });
    await expect(failing).rejects.toThrow("Aborted");
    const next = converter.convert(new Uint8Array([3]), "bin", "docx");
    converter.terminate();
    await expect(waiting).rejects.toThrow("closed");
    await expect(next).rejects.toThrow("closed");
    expect(fakes.map((fake) => fake.terminated())).toEqual([1, 1]);
  });

  it("fails open requests and stops the worker on terminate", async () => {
    const fake = fakeWorker();
    const converter = createConverter(() => fake.worker);
    const result = converter.convert(new Uint8Array([1]), "docx", "bin");
    converter.terminate();
    await expect(result).rejects.toThrow("closed");
    expect(fake.terminated()).toBe(1);
  });

  // Mit dem Dokument verschwindet sein Rahmen und mit ihm ein Bild, das noch lädt: Ein Speichern, das darauf
  // gewartet hat, läuft weiter (media.ts) und fragt einen Konverter, den niemand ein zweites Mal schließt.
  it("starts no worker for a conversion asked for after it was closed", async () => {
    const { fakes, converter } = withWorkers();
    const open = converter.convert(new Uint8Array([1]), "docx", "bin");
    converter.terminate();
    await expect(open).rejects.toThrow("closed");

    const late = converter.convert(new Uint8Array([2]), "bin", "docx");
    fakes[1]?.reply({ id: fakes[1].sent[0]?.id ?? 0, bytes: new Uint8Array([9]) });
    await expect(late).rejects.toThrow("closed");
    expect(fakes).toHaveLength(1);
  });

  it("fails open requests when the worker crashes and starts a new one next time", async () => {
    const fakes = [fakeWorker(), fakeWorker()];
    let index = 0;
    const converter = createConverter(() => (fakes[index++] as ReturnType<typeof fakeWorker>).worker);
    const result = converter.convert(new Uint8Array([1]), "docx", "bin");
    fakes[0]?.worker.onerror?.({ message: "out of memory" } as ErrorEvent);
    await expect(result).rejects.toThrow("out of memory");

    void converter.convert(new Uint8Array([2]), "docx", "bin").catch(() => {});
    expect(fakes[1]?.sent).toHaveLength(1);
  });
});

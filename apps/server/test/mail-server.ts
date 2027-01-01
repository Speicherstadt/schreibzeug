import { createServer, type Socket } from "node:net";
import { makeTlsPair } from "@schreibzeug/pdf-sign/testing";
import { SMTPServer, type SMTPServerOptions } from "smtp-server";

/** Ein Mailserver für die Tests, auf einem eigenen Port dieses Rechners. */

export type ReceivedMail = {
  from: string;
  to: string[];
  raw: string;
  secure: boolean;
  user: string | undefined;
};

export const MAIL_USER = "schreibzeug@example.org";
export const MAIL_PASSWORD = "geheim:mit/Zeichen";
const tls = makeTlsPair("localhost");
export const MAIL_CA = tls.cert;

/** Nimmt Mails nach STARTTLS und Anmeldung an; `options` ändert das, etwa um eine Adresse abzulehnen. */
export const startMailServer = async (options: SMTPServerOptions = {}, port = 0) => {
  const received: ReceivedMail[] = [];
  const server = new SMTPServer({
    ...tls,
    authMethods: ["PLAIN", "LOGIN"],
    onAuth: ({ username, password }, _session, done) =>
      username === MAIL_USER && password === MAIL_PASSWORD
        ? done(null, { user: username })
        : done(new Error("Invalid username or password")),
    onData: (stream, session, done) => {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("end", () => {
        received.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
          to: session.envelope.rcptTo.map(({ address }) => address),
          raw: Buffer.concat(chunks).toString("utf8"),
          secure: session.secure,
          user: typeof session.user === "string" ? session.user : undefined,
        });
        done();
      });
    },
    ...options,
  });
  server.on("error", () => {});
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.server.address();
  const listening = typeof address === "object" && address ? address.port : 0;
  return {
    port: listening,
    received,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

/** Ein Server, der nur sagt, was `answer` zu einer Zeile sagt; merkt sich, was kam; `open`: wie viele Verbindungen noch stehen, `say`: etwas ungefragt sagen. */
export const startRawServer = async (greeting: string, answer: (line: string) => string) => {
  const lines: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    if (greeting) socket.write(`${greeting}\r\n`);
    socket.on("data", (chunk) => {
      for (const line of chunk.toString().split("\r\n").filter(Boolean)) {
        lines.push(line);
        const reply = answer(line);
        if (reply) socket.write(`${reply}\r\n`);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const say = (line: string) => {
    for (const socket of sockets) socket.write(`${line}\r\n`);
  };
  const stop = async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return {
    port: typeof address === "object" && address ? address.port : 0,
    lines,
    open: () => sockets.size,
    say,
    stop,
  };
};

/** Betreff und Text einer Mail, lesbar: RFC 2047 im Betreff, quoted-printable oder Base64 im Text. */
export const readMail = (raw: string) => {
  const split = raw.indexOf("\r\n\r\n");
  const headers = raw.slice(0, split).replace(/\r\n[ \t]+/g, " ");
  const header = (name: string) =>
    (new RegExp(`^${name}: (.*)$`, "im").exec(headers)?.[1] ?? "").replace(
      /=\?utf-8\?([bq])\?(.*?)\?=\s*/gi,
      (_, encoding: string, text: string) =>
        encoding.toLowerCase() === "b"
          ? Buffer.from(text, "base64").toString("utf8")
          : decodeQuoted(text.replaceAll("_", " ")),
    );
  const body = raw.slice(split + 4);
  const encoding = header("content-transfer-encoding").toLowerCase();
  const text =
    encoding === "base64"
      ? Buffer.from(body, "base64").toString("utf8")
      : encoding === "quoted-printable"
        ? decodeQuoted(body.replace(/=\r\n/g, ""))
        : body;
  return { headers, header, text: text.replaceAll("\r\n", "\n") };
};

const decodeQuoted = (text: string) =>
  Buffer.from(
    text.replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))),
    "latin1",
  ).toString("utf8");

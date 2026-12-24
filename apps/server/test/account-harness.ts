import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AccountContents,
  accountContentsSchema,
  type FileNode,
  invitationSchema,
  nodeSchema,
  signatureRequestSchema,
  versionSchema,
} from "@schreibzeug/files-api";
import { eq, sql } from "drizzle-orm";
import { user } from "../src/db/schema";
import type { TestServer } from "./harness";

/** Schritte für die Tests zum Löschen eines Kontos (account-delete*.test.ts), über die API wie in der App. */

const SELF = "http://localhost";
const FORMULAR = new Uint8Array(readFileSync(join(import.meta.dirname, "../../../test-files/formular.pdf")));
export const STROKES = [
  [
    { x: 0, y: 0 },
    { x: 10, y: 5 },
  ],
];

export type Person = { name: string; id: string; email: string; cookie: string };

export const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const errorCode = async (reply: Response) =>
  ((await reply.json()) as { error?: { code?: string } }).error?.code;

export const stepsOn = (server: TestServer) => {
  const call = (path: string, who?: Person, { headers, ...init }: RequestInit = {}) =>
    server.app.request(path, {
      ...init,
      headers: {
        origin: SELF,
        ...(typeof init.body === "string" ? { "content-type": "application/json" } : {}),
        ...(who ? { cookie: who.cookie } : {}),
        ...headers,
      },
    });

  /** Ein neues Konto mit eigener, bestätigter Adresse: Eine Freigabe an sie wartet nicht (shares.ts). */
  const person = async (name: string): Promise<Person> => {
    const email = `${crypto.randomUUID()}@example.org`;
    const cookie = await server.signUp(name, email);
    const me = (await (await call("/api/me", { name, id: "", email, cookie })).json()) as { id: string };
    server.db.update(user).set({ emailVerified: true }).where(eq(user.id, me.id)).run();
    return { name, id: me.id, email, cookie };
  };

  const folder = async (who: Person, name: string, parentId: string | null = null): Promise<FileNode> =>
    nodeSchema.parse(await (await call("/api/folders", who, json("POST", { name, parentId }))).json());

  const upload = async (
    who: Person,
    name: string,
    content: string | Uint8Array,
    parentId?: string,
  ): Promise<FileNode> => {
    const body = new FormData();
    body.set("file", new File([content as string], name));
    if (parentId) body.set("parentId", parentId);
    return nodeSchema.parse(await (await call("/api/files", who, { method: "POST", body })).json());
  };

  const save = (who: Person, id: string, body: string) =>
    call(`/api/files/${id}/content`, who, { method: "PUT", body, headers: { "content-type": "text/plain" } });

  const share = (owner: Person, id: string, to: Person, role: "view" | "edit" = "edit") =>
    call(`/api/nodes/${id}/shares`, owner, json("PUT", { email: to.email, role }));

  /** Ein PDF mit einem Vorgang, um den nur Eva gebeten ist; `token` ist ihr Link. */
  const signatureRequest = async (owner: Person, name: string, parentId?: string) => {
    const file = await upload(owner, name, FORMULAR, parentId);
    const reply = await call(
      `/api/files/${file.id}/signature-requests`,
      owner,
      json("POST", {
        signers: [
          {
            name: "Eva",
            email: "eva@example.org",
            fields: [{ page: 0, x: 0.5, y: 0.8, width: 0.3, height: 0.08 }],
          },
        ],
        days: 7,
        version: file.version,
      }),
    );
    const request = signatureRequestSchema.parse(await reply.json());
    return { file, request, token: request.signers[0]?.token ?? "" };
  };

  const sign = (token: string) =>
    call(`/api/sign/${token}/sign`, undefined, json("POST", { strokes: STROKES }));

  const invite = async (owner: Person, id: string): Promise<string> =>
    (
      (await (
        await call(`/api/nodes/${id}/invites`, owner, json("POST", { role: "view", days: 7 }))
      ).json()) as { token: string }
    ).token;

  const invitation = async (token: string) => {
    const reply = await call(`/api/invites/${token}`);
    return reply.ok ? invitationSchema.parse(await reply.json()) : null;
  };

  /** Was unter `parentId` liegt (`root`: ganz oben), nach Namen. */
  const children = async (who: Person, parentId = "root"): Promise<FileNode[]> =>
    ((await (await call(`/api/nodes?parent=${parentId}`, who)).json()) as { children: FileNode[] }).children;

  const authors = async (who: Person, id: string) =>
    versionSchema
      .array()
      .parse(await (await call(`/api/files/${id}/versions`, who)).json())
      .map(({ number, author }) => [number, author ?? null]);

  const contents = async (admin: Person, id: string): Promise<AccountContents> =>
    accountContentsSchema.parse(await (await call(`/api/admin/accounts/${id}/contents`, admin)).json());

  const remove = (admin: Person, id: string, files: unknown) =>
    call(`/api/admin/accounts/${id}/delete`, admin, json("POST", { files }));

  const transferTo = (admin: Person, id: string, to: string) => remove(admin, id, { action: "transfer", to });

  /** Löscht mit den Dateien, nachdem der Dialog gezeigt hat, was dazugehört. */
  const deleteAll = async (admin: Person, id: string) =>
    remove(admin, id, { action: "delete", seen: await contents(admin, id) });

  return {
    call,
    person,
    folder,
    upload,
    save,
    share,
    signatureRequest,
    sign,
    invite,
    invitation,
    children,
    authors,
    contents,
    remove,
    transferTo,
    deleteAll,
  };
};

export type Steps = ReturnType<typeof stepsOn>;

const tableNames = (server: TestServer) =>
  server.db
    .all<{ name: string }>(
      sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`,
    )
    .map(({ name }) => name);

/** Alles, was in der Datenbank steht, Tabelle für Tabelle: zum Vergleich vorher und nachher. */
export const dump = (server: TestServer) =>
  Object.fromEntries(
    tableNames(server).map((name) => [name, server.db.$client.query(`select * from "${name}"`).all()]),
  );

/** Die Tabellen, in denen `text` noch irgendwo steht: Auch eine neue Tabelle mit Kontobezug fällt so auf. */
export const tablesNaming = (server: TestServer, text: string): string[] =>
  Object.entries(dump(server))
    .filter(([, rows]) => JSON.stringify(rows).includes(text))
    .map(([name]) => name);

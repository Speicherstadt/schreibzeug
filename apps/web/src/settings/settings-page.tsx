import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { useAccount } from "../account/context";
import { useFiles } from "../api/context";
import { PageHeader } from "../files/page";
import { m } from "../paraglide/messages";
import { AccessTokens } from "./access-tokens";
import { AccountsSection } from "./accounts-section";
import { LanguageSection } from "./language-section";
import { PasswordSection } from "./password-section";
import { StorageSection } from "./storage-section";

/** Was nur Admins sehen; der Server prüft es ohnehin bei jeder Anfrage (apps/server src/accounts/routes.ts). */
const AdminSections = () => {
  const { accounts } = useFiles();
  const me = useQuery(accounts.me());
  return me.data?.role === "admin" ? <AccountsSection /> : null;
};

/** Was von einer Abfrage zählt, damit ein Abschnitt seine Höhe hat. */
type Loading = Pick<UseQueryResult, "isFetched" | "failureCount" | "fetchStatus">;

/** So lange (ms) wartet ein Abschnitt höchstens: Bleibt eine Antwort aus, ist er trotzdem zu bedienen. */
const PATIENCE = 4_000;

/**
 * Zeigt Abschnitte erst, wenn alles darüber seine Höhe hat: Sonst rutschen sie beim Laden unter dem Finger weg. Bis
 * dahin sind sie nur unsichtbar, nicht ausgehängt: Eingaben bleiben, und die Seite ist lang genug für den Sprung zu
 * „Speicher“. Nach dem ersten Fehlschlag, ohne Netz und nach `PATIENCE` wartet niemand länger. Was einmal zu sehen
 * war, bleibt es, auch wenn das Netz zurückkommt und noch einmal gefragt wird: Unsichtbar verlöre ein Feld den Fokus.
 */
const ShownAfter = ({ above, children }: { above: Loading[]; children: ReactNode }) => {
  const waiting = above.some(
    ({ isFetched, failureCount, fetchStatus }) =>
      !isFetched && failureCount === 0 && fetchStatus !== "paused",
  );
  const [shown, setShown] = useState(!waiting);
  if (!waiting && !shown) setShown(true);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), PATIENCE);
    return () => clearTimeout(timer);
  }, []);
  return <div className={waiting && !shown ? "invisible contents" : "contents"}>{children}</div>;
};

/**
 * Was es nur auf einem Server gibt. Die Abfragen stehen über den Abschnitten, auch über „Speicher“: So zeichnet React
 * beide mit demselben Stand. Daneben zeigte sich das Passwort manchmal ein Bild, bevor „Speicher“ gewachsen war.
 */
const ServerSections = () => {
  const { queries, tokens } = useFiles();
  const { hasPassword } = useAccount();
  const storage = useQuery(queries.storage());
  const password = useQuery(hasPassword);
  const tokenList = useQuery(tokens.list());
  return (
    <>
      <StorageSection />
      <ShownAfter above={[storage, password]}>
        <PasswordSection />
        <AccessTokens />
      </ShownAfter>
      <ShownAfter above={[storage, password, tokenList]}>
        <AdminSections />
      </ShownAfter>
    </>
  );
};

/**
 * Die Einstellungen der Person: die Sprache, und auf einem Schreibzeug-Server der Platz ihrer
 * Dateien, das Passwort, die Zugangsschlüssel und, für Admins, die Konten.
 */
export const SettingsPage = () => {
  const { info } = useFiles();
  return (
    <section className="flex flex-col gap-6" aria-label={m.settings_title()}>
      <PageHeader title={m.settings_title()} />
      <LanguageSection />
      {info.mode === "server" && <ServerSections />}
    </section>
  );
};

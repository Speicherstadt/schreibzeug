import { useQuery } from "@tanstack/react-query";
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

/**
 * Was unter „Speicher“ steht, erst, wenn alles darüber seine Höhe hat: Sonst rutscht es beim Laden unter dem
 * Finger weg. Nach einem ersten Fehlschlag wartet es nicht länger.
 */
const SectionsBelowStorage = () => {
  const { queries, tokens } = useFiles();
  const { hasPassword } = useAccount();
  const above = [useQuery(queries.storage()), useQuery(hasPassword), useQuery(tokens.list())];
  if (above.some(({ isPending, failureCount }) => isPending && failureCount === 0)) return null;
  return (
    <>
      <PasswordSection />
      <AccessTokens />
      <AdminSections />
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
      {info.mode === "server" && (
        <>
          <StorageSection />
          <SectionsBelowStorage />
        </>
      )}
    </section>
  );
};

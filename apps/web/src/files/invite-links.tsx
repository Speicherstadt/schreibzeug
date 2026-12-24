import { type FileNode, INVITE_DAYS, type Invite, type ShareRole } from "@schreibzeug/files-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, X } from "lucide-react";
import { useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { fileKeys } from "../api/files";
import { mayHaveWorked, sentOnline } from "../api/lost";
import { formatDay } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { CopyButton } from "../ui/copy-button";
import { Failure } from "../ui/failure";
import { Input } from "../ui/input";
import { Select } from "../ui/select";
import { StaleList } from "../ui/stale-list";
import { useOneAtATime } from "../ui/use-one-at-a-time";
import { RoleSelect } from "./role-select";

type Days = (typeof INVITE_DAYS)[number];

export const daysLabel = (days: Days): string =>
  days === 1 ? m.invite_links_days_one() : m.invite_links_days_other({ count: String(days) });
const ROLE_TEXT: Record<ShareRole, () => string> = {
  edit: m.invite_links_role_edit,
  view: m.invite_links_role_view,
};

/** What tells links apart for the eye and for a screenreader: the right and until when it holds. */
const summaryOf = (link: Invite): string =>
  m.invite_links_summary({ role: ROLE_TEXT[link.role](), date: formatDay(link.expiresAt) });

/** Where a link leads: the invitation page of this web app (router.tsx /invite/$token). */
export const inviteUrl = (token: string): string => `${window.location.origin}/invite/${token}`;

/**
 * Links that share the node with whoever opens them: they sign in or create an account, even when
 * sign-up is closed, and get the link's role (apps/server src/files/invites.ts).
 */
export const InviteLinks = ({ node }: { node: FileNode }) => {
  const { queries, commands } = useFiles();
  const queryClient = useQueryClient();
  const links = useQuery(queries.invites(node.id));
  const [role, setRole] = useState<ShareRole>("view");
  const [days, setDays] = useState<Days>(7);
  // Auch nach einem Fehler, denn ging nur die Antwort verloren, hat der Server es getan; dann ohne darauf zu warten.
  const refresh = () => queryClient.invalidateQueries({ queryKey: fileKeys.invites(node.id) });
  const create = useMutation({
    mutationFn: (input: { role: ShareRole; days: Days }) => commands.createInvite(node.id, input),
    onSuccess: refresh,
    onError: () => void refresh(),
  });
  const remove = useMutation({
    mutationFn: (token: string) => commands.removeInvite(node.id, token),
    onMutate: sentOnline,
    onSuccess: refresh,
    onError: () => void refresh(),
  });
  const once = useOneAtATime();
  // Nur eine Aktion zugleich, sonst ginge der Fehler der ersten verloren.
  const busy = create.isPending || remove.isPending;

  return (
    <section
      aria-label={m.invite_links_label()}
      className="flex flex-col gap-2 border-t border-[var(--border)] pt-4"
    >
      <span className="text-sm font-medium">{m.invite_links_title()}</span>
      <div className="flex flex-wrap gap-2">
        <RoleSelect value={role} label={m.invite_links_role()} onChange={setRole} />
        <Select
          aria-label={m.invite_links_valid()}
          value={days}
          onChange={(event) => setDays(Number(event.target.value) as Days)}
        >
          {INVITE_DAYS.map((value) => (
            <option key={value} value={value}>
              {daysLabel(value)}
            </option>
          ))}
        </Select>
        <Button
          variant="outline"
          className={`ml-auto ${TOUCH_SIZE}`}
          disabled={busy}
          onClick={() => {
            remove.reset();
            once(() => create.mutateAsync({ role, days }));
          }}
        >
          <Link2 size={15} />
          {m.invite_links_create()}
        </Button>
      </div>
      {create.isError && <Failure>{messageOf(create.error)}</Failure>}
      {/* Nicht `Failure`: Das Laden hat niemand ausgelöst, der Dialog soll dafür nicht springen. */}
      {links.isError && !links.data && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {messageOf(links.error)}
        </p>
      )}
      <StaleList query={links} />
      {links.data && links.data.length > 0 && (
        <ul aria-label={m.invite_links_active()} className="m-0 flex list-none flex-col gap-2 p-0">
          {links.data.map((link, index) => (
            /* The link and its buttons on one line, so the buttons sit beside the link; the summary
               below, and under it a failure to copy (order-last in CopyButton). */
            <li
              key={link.token}
              data-invite={link.token}
              className="flex flex-wrap items-center gap-x-2 gap-y-0.5"
            >
              <Input
                readOnly
                aria-label={m.invite_links_link()}
                value={inviteUrl(link.token)}
                onFocus={(event) => event.currentTarget.select()}
                height="sm"
                className="flex-1"
              />
              <CopyButton
                text={inviteUrl(link.token)}
                label={m.invite_links_copy({ number: String(index + 1), summary: summaryOf(link) })}
                copiedText={m.invite_links_copied({ number: String(index + 1) })}
              />
              <Button
                variant="ghost"
                className={TOUCH_SIZE}
                aria-label={m.invite_links_delete()}
                disabled={busy}
                onClick={() => {
                  create.reset();
                  remove.mutate(link.token);
                }}
              >
                <X size={15} />
              </Button>
              <span className="w-full text-xs text-[var(--muted-foreground)]">{summaryOf(link)}</span>
              {remove.isError && remove.variables === link.token && (
                <Failure className="w-full">
                  {mayHaveWorked(remove)
                    ? m.invite_links_delete_unsure()
                    : m.invite_links_delete_failed({ reason: messageOf(remove.error) })}
                </Failure>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

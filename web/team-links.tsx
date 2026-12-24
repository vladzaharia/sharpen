import type { Teams } from "./client";
import { ListRow, RowList } from "./list";
import { useRosterDenial } from "./office-roster";
import { type Link, plural } from "./team-badges";
import { ConfirmDialog, Notice, StatusBadge, toast } from "./ui";
import { useWrite } from "./use-write";
import { useWorkspace } from "./workspace";

export {
  channelBroken,
  plural,
  roleGone,
  teamBadges,
  teamProblem,
  unaddedNames,
} from "./team-badges";
export type { Link };
export type Suggestion = Teams["suggestions"][number];

const REASONS: Record<string, string> = {
  name: "Same name",
  number: "Same number",
  role: "Same role",
  "role-access": "Team role has access",
  "same-team": "Same team",
  "last-season": "Linked last season",
};
export const reasons = (evidence: string[]) =>
  evidence.flatMap((item) => REASONS[item] ?? []).join(", ");

export const roleName = (data: Teams, id: string) =>
  data.roles.find((role) => role.id === id)?.name;
export const channelName = (data: Teams, id: string) =>
  data.channels?.find((channel) => channel.id === id)?.name;

export function suggestionText(data: Teams, item: Suggestion) {
  return item.kind === "team-role"
    ? `@${roleName(data, item.targetRef)}`
    : `#${channelName(data, item.targetRef)}`;
}

/** The suggestions that can still be linked: the role or channel is there and nobody's yet. */
export const suggestionsOf = (data: Teams) =>
  data.suggestions.filter(
    ({ kind, teamId, targetRef }) =>
      data.teams.some((team) => team.id === teamId) &&
      (kind === "team-role"
        ? !!roleName(data, targetRef) &&
          !data.rankRoleIds.includes(targetRef) &&
          !data.teams.some((team) => team.role_ids.includes(targetRef))
        : !!channelName(data, targetRef) &&
          !data.links.some(
            (link) =>
              link.channelId === targetRef ||
              (link.id === teamId && link.channelId),
          )),
  );

/** Individual suggestions can include lower-confidence matches. A bulk save uses only strong matches. */
export function AcceptDialog({
  data,
  items,
  onClose,
  individual,
}: {
  data: Teams;
  items: Suggestion[];
  onClose: () => void;
  individual?: { name: string; busy: boolean; save: () => Promise<void> };
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, true);
  const denied = useRosterDenial(guild, "teams");
  const stale = items.some(
    (item) =>
      !data.suggestions.some(
        (current) =>
          current.teamId === item.teamId &&
          current.kind === item.kind &&
          current.targetRef === item.targetRef &&
          (individual || current.strong),
      ) ||
      !data.teams.some((team) => team.id === item.teamId) ||
      (item.kind === "team-role"
        ? !roleName(data, item.targetRef) ||
          data.teams.some((team) => team.role_ids.includes(item.targetRef))
        : !channelName(data, item.targetRef) ||
          data.links.some(
            (link) =>
              link.channelId === item.targetRef ||
              (link.id === item.teamId && link.channelId),
          )),
  );
  function accept() {
    if (individual) {
      void individual.save().then(onClose);
      return;
    }
    write.mutate(
      {
        action: "team-suggestions-accept",
        items: items.map(({ kind, teamId, targetRef }) => ({
          kind,
          teamId,
          targetRef,
        })),
      },
      {
        onSuccess: ({ applied = 0 }) => {
          if (applied === items.length)
            toast(`${plural(applied, "suggestion")} linked.`);
          else
            toast(
              `Linked ${applied} of ${items.length}. Other links changed.`,
              "neutral",
            );
          onClose();
        },
        onError: denied,
      },
    );
  }
  return (
    <ConfirmDialog
      title={
        individual
          ? `Link ${individual.name}?`
          : `Link ${plural(items.length, "suggestion")}?`
      }
      confirm={individual ? "Link" : `Link ${items.length}`}
      busy={write.isPending || individual?.busy}
      disabled={stale}
      error={write.error}
      onClose={onClose}
      onConfirm={accept}
    >
      {stale ? (
        <Notice tone="warning">Suggestions changed.</Notice>
      ) : (
        <RowList label="Suggested links" cells={{ badge: true }}>
          {items.map((item) => {
            const team = data.teams.find((entry) => entry.id === item.teamId);
            const channel =
              item.kind === "team-channel"
                ? data.channels?.find((c) => c.id === item.targetRef)
                : undefined;
            const target = suggestionText(data, item);
            return (
              <ListRow
                key={`${item.kind}${item.teamId}${item.targetRef}`}
                item={`${item.kind}${item.teamId}${item.targetRef}`}
                className="list-row--wrap"
                name={target}
                meta={[!individual && team?.name, reasons(item.evidence)]
                  .filter(Boolean)
                  .join(". ")}
                badge={
                  channel &&
                  channel.state !== "ok" && (
                    <StatusBadge status={channel.state} />
                  )
                }
              />
            );
          })}
        </RowList>
      )}
    </ConfirmDialog>
  );
}

/** Check again and the per-cell accept and dismiss. */
export function useLinkAction(data: Teams) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, true);
  const denied = useRosterDenial(guild, "teams");
  const act = async (payload: object, message?: string) => {
    try {
      await write.mutateAsync(payload);
      if (message) toast(message);
      return true;
    } catch (error) {
      denied(error);
      toast(
        error instanceof Error ? error.message : "Unable to save.",
        "error",
      );
      return false;
    }
  };
  return { act, busy: write.isPending };
}

import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import type { Team } from "../src/profiles";
import { type ChannelChoice, type Teams, workspaceKey } from "./client";
import { FilterBar, ListRow, RowList } from "./list";
import { useRosterDenial } from "./office-roster";
import { type Link, plural, roleGone } from "./team-badges";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Modal,
  Notice,
  StatusBadge,
  toast,
} from "./ui";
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

/** A competing save refreshes the choices, leaving this draft for comparison. */
function useLinkWrite(csrf: string, onDone: () => void) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const write = useWrite(guild, csrf, true);
  const denied = useRosterDenial(guild, "teams");
  async function run(payload: object, message: string, done = onDone) {
    try {
      await write.mutateAsync(payload);
      toast(message);
      done();
    } catch (error) {
      if (denied(error)) return;
      if (error instanceof Error && error.message.startsWith("Changed by")) {
        void queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      }
    }
  }
  return { write, run };
}

function LinkOptions({
  label,
  query,
  onChange,
  children,
}: {
  label: string;
  query: string;
  onChange: (value: string) => void;
  children: ReactNode[];
}) {
  return (
    <div className="link-options">
      <FilterBar search={{ placeholder: "Search", value: query, onChange }} />
      {children.length > 0 ? (
        <RowList
          label={label}
          cells={{ check: true, badge: true, action: true }}
        >
          {children}
        </RowList>
      ) : (
        <Empty
          action={
            query && <Button onClick={() => onChange("")}>Clear search</Button>
          }
        >
          {query ? `No matching ${label}.` : `No ${label}.`}
        </Empty>
      )}
    </div>
  );
}

function LinkConflict({
  current,
  keep,
  reset,
}: {
  current: string;
  keep: () => void;
  reset: () => void;
}) {
  return (
    <div className="roster-conflict">
      <Notice tone="warning">Links changed.</Notice>
      <dl className="roster-facts">
        <div>
          <dt>Current</dt>
          <dd>{current || "None"}</dd>
        </div>
      </dl>
      <div className="actions">
        <Button onClick={reset}>Use current</Button>
        <Button onClick={keep}>Keep my changes</Button>
      </div>
    </div>
  );
}

function holders(data: Teams, team: Team, role: string) {
  return data.teams.find(
    (other) => other.id !== team.id && other.role_ids.includes(role),
  );
}

export function RolesDialog({
  data,
  team,
  link,
  preselect,
  onClose,
}: {
  data: Teams;
  team: Team;
  link: Link;
  preselect?: string;
  onClose: () => void;
}) {
  // Compare with the version the editor opened, even after a background read.
  const [expected, setExpected] = useState(link.stamp);
  const stale = expected !== link.stamp;
  const current = link.roles
    .filter((role) => !roleGone(data, role))
    .map((role) => role.id);
  const [chosen, setChosen] = useState<string[]>(
    preselect && !current.includes(preselect)
      ? [...current, preselect]
      : current,
  );
  const [query, setQuery] = useState("");
  const [review, setReview] = useState<"clear" | "move">();
  const { write, run } = useLinkWrite(data.csrf, onClose);
  const suggested = new Map(
    data.suggestions
      .filter((item) => item.kind === "team-role" && item.teamId === team.id)
      .map((item) => [item.targetRef, item.evidence]),
  );
  const order = (id: string) =>
    current.includes(id)
      ? 0
      : suggested.has(id)
        ? 1
        : holders(data, team, id)
          ? 3
          : 2;
  const options = data.roles
    .filter(
      (role) =>
        !data.rankRoleIds.includes(role.id) &&
        role.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => order(a.id) - order(b.id) || a.name.localeCompare(b.name));
  const taken = chosen.flatMap((id) => {
    const holder = holders(data, team, id);
    return holder ? [{ holder, id }] : [];
  });
  const moving = [...new Set(taken.map((item) => item.holder.id))];
  const warning = moving
    .map((holderId) => {
      const holder = data.teams.find((item) => item.id === holderId);
      if (!holder) return "";
      const left = holder.role_ids.filter(
        (id) => !chosen.includes(id) && roleName(data, id),
      );
      return left.length
        ? `${holder.name} keeps ${left.map((id) => `@${roleName(data, id)}`).join(", ")}.`
        : `${holder.name} keeps no role.`;
    })
    .join(" ");
  const changed =
    chosen.length !== current.length ||
    chosen.some((id) => !current.includes(id)) ||
    link.roles.some((role) => roleGone(data, role));
  const busy = write.isPending;
  const available = chosen.filter(
    (id) => roleName(data, id) && !data.rankRoleIds.includes(id),
  );
  const missing = available.length !== chosen.length;
  const blocked = busy || stale;
  const update = (ids: string[]) => {
    setExpected(link.stamp);
    setChosen(ids);
    setReview(undefined);
    write.reset();
  };
  const save = (clear: boolean) =>
    void run(
      {
        action: "team-link-roles",
        teamId: team.id,
        roleIds: clear ? [] : chosen,
        expected,
        move: !clear && taken.length > 0,
      },
      clear ? "Roles cleared." : "Roles saved.",
    );
  const valid = !missing && chosen.length <= 25;
  const display = (ids: string[]) =>
    ids.map((id) => `@${roleName(data, id) || "Deleted role"}`).join(", ");
  return (
    <Modal
      title={`${team.name} roles`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {link.roles.length > 0 ? (
            <Button
              variant="quiet"
              className="is-danger"
              disabled={blocked}
              onClick={() => setReview("clear")}
            >
              Clear
            </Button>
          ) : (
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
          )}
          <Button
            variant="primary"
            disabled={blocked || !changed || !valid}
            onClick={() => {
              if (!chosen.length) setReview("clear");
              else if (taken.length) setReview("move");
              else save(false);
            }}
          >
            {taken.length ? "Move link" : "Save"}
          </Button>
        </>
      }
    >
      {stale && (
        <LinkConflict
          current={display(current)}
          reset={() => update(current)}
          keep={() => update(chosen)}
        />
      )}
      {missing && (
        <div className="roster-conflict">
          <Notice tone="warning">
            A selected role is no longer available.
          </Notice>
          <Button onClick={() => update(available)}>
            Remove unavailable roles
          </Button>
        </div>
      )}
      {chosen.length > 25 && (
        <Notice tone="error">Choose up to 25 roles.</Notice>
      )}
      <LinkOptions label="roles" query={query} onChange={setQuery}>
        {options.map((role) => {
          const holder = holders(data, team, role.id);
          const evidence = suggested.get(role.id);
          const id = `team-role-${role.id}`;
          return (
            <ListRow
              key={role.id}
              check={
                <input
                  id={id}
                  type="checkbox"
                  checked={chosen.includes(role.id)}
                  disabled={busy}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked
                        ? [...chosen, role.id]
                        : chosen.filter((id) => id !== role.id),
                    )
                  }
                />
              }
              name={
                <label htmlFor={id}>
                  {role.color && (
                    <span
                      className="role-dot"
                      style={{ background: role.color }}
                    />
                  )}
                  @{role.name}
                </label>
              }
              meta={[
                current.includes(role.id) && "Current",
                holder?.name,
                evidence ? reasons(evidence) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              action={
                evidence && (
                  <Button
                    variant="quiet"
                    disabled={busy}
                    aria-label={`Dismiss @${role.name}`}
                    onClick={() =>
                      void run(
                        {
                          action: "team-suggestion-dismiss",
                          kind: "team-role",
                          teamId: team.id,
                          targetRef: role.id,
                        },
                        "Suggestion dismissed.",
                        () =>
                          setChosen((ids) =>
                            ids.filter((id) => id !== role.id),
                          ),
                      )
                    }
                  >
                    Dismiss
                  </Button>
                )
              }
            />
          );
        })}
      </LinkOptions>
      {!stale && !review && write.error && (
        <Notice tone="error">{write.error.message}</Notice>
      )}
      {review && !stale && (
        <ConfirmDialog
          title={
            review === "clear"
              ? `Clear roles for ${team.name}?`
              : `Move roles to ${team.name}?`
          }
          confirm={review === "clear" ? "Clear" : "Move link"}
          tone="danger"
          busy={busy}
          disabled={review === "move" && (!valid || !taken.length)}
          error={write.error}
          onClose={() => {
            write.reset();
            setReview(undefined);
          }}
          onConfirm={() => save(review === "clear")}
        >
          {review === "clear" ? (
            <p>{display(current) || "Deleted role"}</p>
          ) : (
            <>
              <dl className="roster-facts">
                {taken.map(({ holder, id }) => (
                  <div key={id}>
                    <dt>{holder.name}</dt>
                    <dd>
                      {"@"}
                      {roleName(data, id)}
                    </dd>
                  </div>
                ))}
              </dl>
              <Notice tone="warning">{warning}</Notice>
            </>
          )}
        </ConfirmDialog>
      )}
    </Modal>
  );
}

/** Reasons a channel suits a team: a stored suggestion, or a channel the team's roles can see. */
function channelReasons(
  team: Team,
  channel: ChannelChoice,
  suggestion?: string[],
) {
  const found = [...(suggestion ?? [])];
  if (
    !found.includes("role-access") &&
    channel.viewRoleIds.some((id) => team.role_ids.includes(id))
  )
    found.push("role-access");
  return found;
}

export function ChannelDialog({
  data,
  team,
  link,
  preselect,
  onClose,
  retry,
}: {
  data: Teams;
  team: Team;
  link: Link;
  preselect?: string;
  onClose: () => void;
  retry: () => void;
}) {
  const [expected, setExpected] = useState(link.stamp);
  const stale = expected !== link.stamp;
  const [chosen, setChosen] = useState(preselect ?? link.channelId ?? "");
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState<"clear" | "move">();
  const { write, run } = useLinkWrite(data.csrf, onClose);
  const suggested = new Map(
    data.suggestions
      .filter((item) => item.kind === "team-channel" && item.teamId === team.id)
      .map((item) => [item.targetRef, item.evidence]),
  );
  const channels = data.channels ?? [];
  const holder = (id: string) =>
    data.links.find((other) => other.id !== team.id && other.channelId === id);
  const holderTeam = (id: string) =>
    data.teams.find((item) => item.id === holder(id)?.id);
  const reasonsOf = (channel: ChannelChoice) =>
    channelReasons(team, channel, suggested.get(channel.id));
  const order = (channel: ChannelChoice) =>
    channel.id === link.channelId
      ? 0
      : reasonsOf(channel).length
        ? 1
        : holder(channel.id)
          ? 3
          : 2;
  const options = channels
    .filter((channel) =>
      channel.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
  const selected = channels.find((channel) => channel.id === chosen);
  const other = chosen ? holderTeam(chosen) : undefined;
  const busy = write.isPending;
  const base = {
    action: "team-link-channel",
    teamId: team.id,
    expected,
  };
  const original = link.channelId && channelName(data, link.channelId);
  const current = original
    ? `#${original}`
    : link.channelId
      ? "Deleted channel"
      : "";
  const valid = !!selected && chosen !== link.channelId;
  const update = (value: string) => {
    setExpected(link.stamp);
    setConfirming(undefined);
    setChosen(value);
    write.reset();
  };
  const save = () => {
    if (other || link.posts || selected?.state !== "ok") setConfirming("move");
    else
      void run({ ...base, channelId: chosen, move: false }, "Channel saved.");
  };
  const clearing = confirming === "clear";
  return (
    <Modal
      title={`${team.name} channel`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {link.channelId ? (
            <Button
              variant="quiet"
              className="is-danger"
              disabled={busy || stale || !data.channels}
              onClick={() => setConfirming("clear")}
            >
              Clear
            </Button>
          ) : (
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
          )}
          <Button
            variant="primary"
            disabled={busy || stale || !valid}
            onClick={save}
          >
            {other ? "Move link" : "Save"}
          </Button>
        </>
      }
    >
      {stale && (
        <LinkConflict
          current={current}
          reset={() => update(link.channelId ?? "")}
          keep={() => update(chosen)}
        />
      )}
      {data.channels ? (
        <>
          <LinkOptions label="channels" query={query} onChange={setQuery}>
            {options.map((channel) => {
              const why = reasonsOf(channel);
              const owner = holderTeam(channel.id);
              const id = `team-channel-${channel.id}`;
              return (
                <ListRow
                  key={channel.id}
                  check={
                    <input
                      id={id}
                      type="radio"
                      name="channel"
                      checked={chosen === channel.id}
                      disabled={busy}
                      onChange={() => setChosen(channel.id)}
                    />
                  }
                  name={<label htmlFor={id}>#{channel.name}</label>}
                  meta={[
                    link.channelId === channel.id && "Current",
                    owner?.name,
                    why.length ? reasons(why) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  badge={
                    channel.state === "public" ? (
                      <StatusBadge status="public" />
                    ) : channel.state === "no-access" ? (
                      <StatusBadge status="no-access" />
                    ) : null
                  }
                  action={
                    suggested.has(channel.id) && (
                      <Button
                        variant="quiet"
                        disabled={busy}
                        aria-label={`Dismiss #${channel.name}`}
                        onClick={() =>
                          void run(
                            {
                              action: "team-suggestion-dismiss",
                              kind: "team-channel",
                              teamId: team.id,
                              targetRef: channel.id,
                            },
                            "Suggestion dismissed.",
                          )
                        }
                      >
                        Dismiss
                      </Button>
                    )
                  }
                />
              );
            })}
          </LinkOptions>
          {chosen && !selected && (
            <Notice tone="warning">The selected channel is unavailable.</Notice>
          )}
        </>
      ) : (
        <Failure error={new Error("Unable to load channels.")} retry={retry} />
      )}
      {!stale && !confirming && write.error && (
        <Notice tone="error">{write.error.message}</Notice>
      )}
      {confirming && !stale && (
        <ConfirmDialog
          title={
            clearing
              ? "Clear channel?"
              : selected
                ? link.posts
                  ? `Move posts to #${selected.name}?`
                  : other
                    ? `Move #${selected.name}?`
                    : `Link #${selected.name}?`
                : "Channel unavailable"
          }
          confirm={
            clearing
              ? "Clear"
              : link.posts
                ? "Move posts"
                : other
                  ? "Move link"
                  : "Save"
          }
          tone={
            clearing || other || selected?.state !== "ok" ? "danger" : "primary"
          }
          busy={busy}
          disabled={!data.channels || (!clearing && !valid)}
          error={write.error}
          onClose={() => {
            write.reset();
            setConfirming(undefined);
          }}
          onConfirm={() =>
            void (clearing
              ? run({ ...base, channelId: null }, "Channel cleared.")
              : run(
                  { ...base, channelId: chosen, move: !!other },
                  other ? "Link moved." : "Channel saved.",
                ))
          }
        >
          <dl className="roster-facts">
            <div>
              <dt>{team.name}</dt>
              <dd>{current || "No team channel"}</dd>
            </div>
            {link.posts > 0 && (
              <div>
                <dt>{clearing ? "Affected" : "Move"}</dt>
                <dd>{plural(link.posts, "scheduled post")}</dd>
              </div>
            )}
            {!clearing && other && (
              <div>
                <dt>{other.name}</dt>
                <dd>Loses this channel</dd>
              </div>
            )}
            {!clearing && other && !!holder(chosen)?.posts && (
              <div>
                <dt>Affected</dt>
                <dd>{plural(holder(chosen)?.posts ?? 0, "scheduled post")}</dd>
              </div>
            )}
          </dl>
          {!clearing && selected?.state === "public" && (
            <Notice tone="warning">Everyone can see these posts.</Notice>
          )}
          {!clearing && selected?.state === "no-access" && (
            <Notice tone="warning">Can’t post in this channel.</Notice>
          )}
        </ConfirmDialog>
      )}
    </Modal>
  );
}

export function suggestionText(data: Teams, item: Suggestion) {
  return item.kind === "team-role"
    ? `@${roleName(data, item.targetRef)}`
    : `#${channelName(data, item.targetRef)}`;
}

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
            toast(`${plural(applied, "suggestion")} accepted.`);
          else
            toast(
              `Accepted ${applied} of ${items.length}. Other links changed.`,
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
          : `Accept ${plural(items.length, "suggestion")}?`
      }
      confirm="Accept"
      busy={write.isPending || individual?.busy}
      disabled={stale}
      error={write.error}
      onClose={onClose}
      onConfirm={accept}
    >
      {stale ? (
        <Notice tone="warning">
          Suggestions changed. Review the team list.
        </Notice>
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
                className="list-row--wrap"
                name={individual ? target : team?.name}
                meta={[!individual && target, reasons(item.evidence)]
                  .filter(Boolean)
                  .join(" · ")}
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
    } catch (error) {
      denied(error);
      toast(
        error instanceof Error ? error.message : "Unable to save.",
        "error",
      );
    }
  };
  return { act, busy: write.isPending };
}

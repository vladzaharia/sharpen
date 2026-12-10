import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { CANT_ADD, NO_THREAD } from "../src/copy";
import type { Team } from "../src/profiles";
import { type ChannelChoice, type Teams, workspaceKey } from "./client";
import {
  Badge,
  Button,
  ConfirmDialog,
  Failure,
  Modal,
  Notice,
  toast,
} from "./ui";
import { useWrite } from "./use-write";
import { useWorkspace } from "./workspace";

export type Link = Teams["links"][number];
export type Suggestion = Teams["suggestions"][number];

const REASONS: Record<string, string> = {
  name: "Same name",
  number: "Same number",
  role: "Same role",
  "role-access": "Only this team can see it",
  "same-team": "Same team",
  "last-season": "Linked last season",
};
export const reasons = (evidence: string[]) =>
  evidence.map((item) => REASONS[item] ?? item).join(", ");

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

export const roleName = (data: Teams, id: string) =>
  data.roles.find((role) => role.id === id)?.name;
export const channelName = (data: Teams, id: string) =>
  data.channels?.find((channel) => channel.id === id)?.name;

/** True when the stored channel cannot be posted to: the guild lost it, the bot lost access, or a check said so. */
export function channelBroken(data: Teams, link: Link) {
  if (!link.channelId) return false;
  const live = data.channels?.find((channel) => channel.id === link.channelId);
  if (data.channels && !live) return true;
  return live ? live.state === "no-access" : !!link.channelConflict;
}

/** The worst problem of a team, or none. One function for every surface that shows it. */
export function teamProblem(
  data: Teams,
  link: Link,
):
  | "Can't post"
  | "No channel"
  | "No roles"
  | typeof NO_THREAD
  | typeof CANT_ADD
  | undefined {
  if (link.channelId && channelBroken(data, link)) return "Can't post";
  if (!link.channelId) return "No channel";
  if (!link.roles.some((role) => !roleGone(data, role))) return "No roles";
  if (link.thread) return NO_THREAD;
  if (link.unadded.length) return CANT_ADD;
  return undefined;
}

/** Who the Captains thread could not add: their names, or a count when there are many. */
export const unaddedNames = (link: Link) =>
  link.unadded.length <= 3
    ? link.unadded.join(", ")
    : `${link.unadded.length} people`;

export function roleGone(data: Teams, role: Link["roles"][number]) {
  return !!role.conflict || !data.guildRoleIds.includes(role.id);
}

/** Runs a link write; a stale write refreshes the page and says who changed it. */
function useLinkWrite(csrf: string, onDone: () => void) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const write = useWrite(guild, csrf, true);
  async function run(payload: object, message: string) {
    try {
      await write.mutateAsync(payload);
      toast(message);
      onDone();
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Changed by")) {
        toast(error.message, "error");
        void queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
        onDone();
      }
    }
  }
  return { write, run };
}

function Search({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="search-row">
      <input
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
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
  const current = link.roles
    .filter((role) => !roleGone(data, role))
    .map((role) => role.id);
  const [chosen, setChosen] = useState<string[]>(
    preselect && !current.includes(preselect)
      ? [...current, preselect]
      : current,
  );
  const [query, setQuery] = useState("");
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
  return (
    <Modal
      title={`${team.name} roles`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {link.roles.length > 0 && (
            <Button
              variant="quiet"
              className="is-danger"
              disabled={busy}
              onClick={() =>
                void run(
                  {
                    action: "team-link-roles",
                    teamId: team.id,
                    roleIds: [],
                    expected: link.stamp,
                  },
                  "Roles cleared.",
                )
              }
            >
              Clear
            </Button>
          )}
          <Button
            variant="primary"
            disabled={busy || !changed}
            onClick={() =>
              void run(
                {
                  action: "team-link-roles",
                  teamId: team.id,
                  roleIds: chosen,
                  expected: link.stamp,
                  move: taken.length > 0,
                },
                "Roles saved.",
              )
            }
          >
            {taken.length ? "Move link" : "Save"}
          </Button>
        </>
      }
    >
      <Search label="Search roles" value={query} onChange={setQuery} />
      <div className="option-list">
        {options.map((role) => {
          const holder = holders(data, team, role.id);
          const evidence = suggested.get(role.id);
          return (
            <label className="option-row" key={role.id}>
              <input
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
              <span className="option-name">
                <span
                  className="role-dot"
                  style={role.color ? { background: role.color } : undefined}
                />
                @{role.name}
              </span>
              {evidence && (
                <Button
                  variant="quiet"
                  disabled={busy}
                  onClick={(event) => {
                    event.preventDefault();
                    void run(
                      {
                        action: "team-suggestion-dismiss",
                        kind: "team-role",
                        teamId: team.id,
                        targetRef: role.id,
                      },
                      "Suggestion dismissed.",
                    );
                  }}
                >
                  Dismiss
                </Button>
              )}
              {(holder || evidence) && (
                <span className="note">
                  {[holder?.name, evidence ? reasons(evidence) : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </label>
          );
        })}
        {options.length === 0 && <p className="empty">No roles.</p>}
      </div>
      {warning && <Notice tone="warning">{warning}</Notice>}
      {write.error && <Notice tone="error">{write.error.message}</Notice>}
    </Modal>
  );
}

/** Reasons a channel suits a team: a stored suggestion, or a channel only the team's roles can see. */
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
    expected: link.stamp,
  };
  function save() {
    if (link.channelId && link.posts && chosen !== link.channelId)
      setConfirming("move");
    else
      void run(
        { ...base, channelId: chosen, move: !!other },
        other ? "Link moved." : "Channel saved.",
      );
  }
  if (confirming)
    return (
      <ConfirmDialog
        title={
          confirming === "clear"
            ? "Clear channel?"
            : `Move posts to #${selected?.name ?? ""}?`
        }
        confirm={confirming === "clear" ? "Clear" : "Move posts"}
        tone={confirming === "clear" ? "danger" : "primary"}
        busy={busy}
        error={write.error}
        onClose={() => {
          write.reset();
          setConfirming(undefined);
        }}
        onConfirm={() =>
          void (confirming === "clear"
            ? run({ ...base, channelId: null }, "Channel cleared.")
            : run(
                { ...base, channelId: chosen, move: !!other },
                "Channel saved.",
              ))
        }
      >
        <p>
          {plural(link.posts, "scheduled post")}{" "}
          {link.posts === 1
            ? confirming === "clear"
              ? "stops"
              : "moves"
            : confirming === "clear"
              ? "stop"
              : "move"}
          .
        </p>
      </ConfirmDialog>
    );
  return (
    <Modal
      title={`${team.name} channel`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {link.channelId && (
            <Button
              variant="quiet"
              className="is-danger"
              disabled={busy}
              onClick={() =>
                link.posts
                  ? setConfirming("clear")
                  : void run({ ...base, channelId: null }, "Channel cleared.")
              }
            >
              Clear
            </Button>
          )}
          <Button
            variant="primary"
            disabled={busy || !chosen || chosen === link.channelId}
            onClick={save}
          >
            {other ? "Move link" : "Save"}
          </Button>
        </>
      }
    >
      {data.channels ? (
        <>
          <Search label="Search channels" value={query} onChange={setQuery} />
          <div className="option-list" role="radiogroup" aria-label="Channels">
            {options.map((channel) => {
              const why = reasonsOf(channel);
              const owner = holderTeam(channel.id);
              return (
                <label className="option-row" key={channel.id}>
                  <input
                    type="radio"
                    name="channel"
                    checked={chosen === channel.id}
                    disabled={busy}
                    onChange={() => setChosen(channel.id)}
                  />
                  <span className="option-name">#{channel.name}</span>
                  {suggested.has(channel.id) && (
                    <Button
                      variant="quiet"
                      disabled={busy}
                      onClick={(event) => {
                        event.preventDefault();
                        void run(
                          {
                            action: "team-suggestion-dismiss",
                            kind: "team-channel",
                            teamId: team.id,
                            targetRef: channel.id,
                          },
                          "Suggestion dismissed.",
                        );
                      }}
                    >
                      Dismiss
                    </Button>
                  )}
                  {channel.state === "public" && (
                    <Badge tone="warning">Public</Badge>
                  )}
                  {channel.state === "no-access" && (
                    <Badge tone="error">No access</Badge>
                  )}
                  {(why.length > 0 || owner) && (
                    <span className="note">
                      {[owner?.name, why.length ? reasons(why) : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </label>
              );
            })}
            {options.length === 0 && <p className="empty">No channels.</p>}
          </div>
          {other && (
            <Notice tone="warning">{other.name} keeps no channel.</Notice>
          )}
        </>
      ) : (
        <Failure error={new Error("Unable to load channels.")} retry={retry} />
      )}
      {write.error && <Notice tone="error">{write.error.message}</Notice>}
    </Modal>
  );
}

export function AcceptDialog({
  data,
  items,
  onClose,
}: {
  data: Teams;
  items: Suggestion[];
  onClose: () => void;
}) {
  const { write, run } = useLinkWrite(data.csrf, onClose);
  const label = (item: Suggestion): ReactNode => {
    const team = data.teams.find((entry) => entry.id === item.teamId)?.name;
    const target =
      item.kind === "team-role"
        ? `@${roleName(data, item.targetRef)}`
        : `#${channelName(data, item.targetRef)}`;
    return `${team} → ${target}`;
  };
  return (
    <ConfirmDialog
      title={`Accept ${plural(items.length, "suggestion")}?`}
      confirm="Accept"
      busy={write.isPending}
      error={write.error}
      onClose={onClose}
      onConfirm={() =>
        void run(
          {
            action: "team-suggestions-accept",
            items: items.map(({ kind, teamId, targetRef }) => ({
              kind,
              teamId,
              targetRef,
            })),
          },
          `${plural(items.length, "suggestion")} accepted.`,
        )
      }
    >
      <ul className="stack">
        {items.map((item) => (
          <li key={`${item.kind}${item.teamId}${item.targetRef}`}>
            {label(item)}
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}

/** Check again and the per-cell accept and dismiss. */
export function useLinkAction(data: Teams) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, true);
  const act = async (payload: object, message?: string) => {
    try {
      await write.mutateAsync(payload);
      if (message) toast(message);
    } catch (error) {
      toast(
        error instanceof Error ? error.message : "Unable to save.",
        "error",
      );
    }
  };
  return { act, busy: write.isPending };
}

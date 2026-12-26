import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SearchField } from "../../../packages/ui/src";
import {
  CHECK_AGAIN,
  CHECK_AGAIN_FAILED,
  cantRing,
  couldntLoad,
  FIND_CHANNEL,
  FIND_ROLE,
  FORUM_KIND,
  FORUM_POSTS,
  readsToo,
  ringFix,
} from "../../../src/copy";
import type { Team } from "../../../src/profiles";
import { type ChannelChoice, type Teams, workspaceKey } from "../../client";
import { useRosterDenial } from "../../office-roster";
import { Styles } from "../../shell/styles";
import { type Link, plural, roleGone } from "../../team-badges";
import { channelName, reasons, roleName } from "../../team-links";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Notice,
  StatusBadge,
  toast,
} from "../../ui";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import { OfficePane } from "./parts/office-pane";
import css from "./team-discord.css?url";
import { readTeams } from "./teams-data";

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

function Conflict({
  title,
  saved,
  mine,
  reset,
  keep,
}: {
  title: string;
  saved: string;
  mine: string;
  reset: () => void;
  keep: () => void;
}) {
  return (
    <div className="office-team-discord__state">
      <Notice tone="warning">{title}</Notice>
      <dl className="office-team-discord__versus">
        <div>
          <dt>Saved</dt>
          <dd>{saved || "None"}</dd>
        </div>
        <div>
          <dt>Yours</dt>
          <dd>{mine || "None"}</dd>
        </div>
      </dl>
      <div className="actions">
        <Button onClick={reset}>Use saved</Button>
        <Button onClick={keep}>Keep mine</Button>
      </div>
    </div>
  );
}

function Search({
  what,
  query,
  onChange,
  none,
}: {
  what: "roles" | "channels";
  query: string;
  onChange: (value: string) => void;
  none: boolean;
}) {
  return (
    <>
      <SearchField
        label={what === "roles" ? FIND_ROLE : FIND_CHANNEL}
        hideLabel
        placeholder={what === "roles" ? FIND_ROLE : FIND_CHANNEL}
        value={query}
        onChange={(event) => onChange(event.target.value)}
      />
      {none && (
        <Empty
          action={
            query && <Button onClick={() => onChange("")}>Clear search</Button>
          }
        >
          {query ? `No matching ${what}` : `No ${what}`}
        </Empty>
      )}
    </>
  );
}

const differs = (a: readonly string[], b: readonly string[]) =>
  a.length !== b.length || a.some((id) => !b.includes(id));

export function TeamRoles({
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
  // Compare with the version the pane opened, even after a background read.
  const [expected, setExpected] = useState(link.stamp);
  const stale = expected !== link.stamp;
  const current = link.roles
    .filter((role) => !roleGone(data, role))
    .map((role) => role.id);
  const gone = link.roles.length - current.length;
  const [opened] = useState(() =>
    preselect && !current.includes(preselect)
      ? [...current, preselect]
      : current,
  );
  const [chosen, setChosen] = useState<string[]>(opened);
  const [dropped, setDropped] = useState(false);
  const [query, setQuery] = useState("");
  const [review, setReview] = useState<"clear" | "move">();
  const { write, run } = useLinkWrite(data.csrf, onClose);
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState(false);
  const checkAgain = async () => {
    setChecking(true);
    try {
      const fresh = await readTeams(guild, undefined, true);
      queryClient.setQueryData([...workspaceKey(guild), "teams"], fresh);
    } catch {
      toast(CHECK_AGAIN_FAILED);
    } finally {
      setChecking(false);
    }
  };
  const suggested = new Map(
    data.suggestions
      .filter((item) => item.kind === "team-role" && item.teamId === team.id)
      .map((item) => [item.targetRef, item.evidence]),
  );
  const holderOf = (id: string) =>
    data.teams.find(
      (other) => other.id !== team.id && other.role_ids.includes(id),
    );
  const order = (id: string) =>
    current.includes(id) ? 0 : suggested.has(id) ? 1 : holderOf(id) ? 3 : 2;
  const options = data.roles
    .filter(
      (role) =>
        !data.rankRoleIds.includes(role.id) &&
        role.name.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => order(a.id) - order(b.id) || a.name.localeCompare(b.name));
  const names = (ids: readonly string[]) =>
    ids.map((id) => `@${roleName(data, id) || "Deleted role"}`).join(", ");
  const taken = chosen.filter((id) => holderOf(id));
  const losing = [...new Set(taken.flatMap((id) => holderOf(id) ?? []))];
  const available = chosen.filter(
    (id) => roleName(data, id) && !data.rankRoleIds.includes(id),
  );
  const missing = chosen.length - available.length;
  const lost = missing + (dropped ? 0 : gone);
  const changed = differs(chosen, current) || gone > 0;
  const valid = !missing && chosen.length <= 25;
  const busy = write.isPending;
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
      clear || !chosen.length
        ? `${team.name} has no role`
        : `${team.name}: ${names(chosen)}`,
    );
  const move = taken.length > 1 ? `Move ${taken.length} roles` : "Move role";
  return (
    <OfficePane
      title={`${team.name} roles`}
      onClose={onClose}
      busy={busy}
      unsaved={differs(chosen, opened)}
      refusal={
        chosen.length > 25
          ? `Choose up to 25 roles. You have ${chosen.length}`
          : !stale && !review && write.error?.message
      }
      footer={
        <>
          {link.roles.length > 0 ? (
            <Button disabled={blocked} onClick={() => setReview("clear")}>
              Clear
            </Button>
          ) : (
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
          )}
          <Button
            variant="primary"
            aria-busy={busy}
            disabled={blocked || !changed || !valid}
            onClick={() => {
              if (!chosen.length) setReview("clear");
              else if (taken.length) setReview("move");
              else save(false);
            }}
          >
            {taken.length ? move : "Save"}
          </Button>
        </>
      }
    >
      <Styles href={css} />
      {stale && (
        <Conflict
          title="Somebody changed these roles"
          saved={names(current)}
          mine={names(chosen)}
          reset={() => update(current)}
          keep={() => update(chosen)}
        />
      )}
      {lost > 0 && (
        <div className="office-team-discord__state">
          <Notice tone="warning">
            {lost > 1
              ? "Linked roles were deleted in Discord"
              : "A linked role was deleted in Discord"}
          </Notice>
          <Button
            disabled={busy}
            onClick={() => {
              setDropped(true);
              update(available);
            }}
          >
            {lost > 1 ? "Remove them" : "Remove it"}
          </Button>
        </div>
      )}
      <Search
        what="roles"
        query={query}
        onChange={setQuery}
        none={!options.length}
      />
      <ul className="office-team-discord__rows" aria-label="Roles">
        {options.map((role) => {
          const evidence = suggested.get(role.id);
          const meta = [
            current.includes(role.id) && "Current",
            holderOf(role.id)?.name,
            evidence && `Suggested: ${reasons(evidence).toLowerCase()}`,
          ]
            .filter(Boolean)
            .join(" · ");
          const silent = !role.rings && chosen.includes(role.id);
          return (
            <li key={role.id}>
              <label>
                <input
                  type="checkbox"
                  checked={chosen.includes(role.id)}
                  disabled={busy}
                  onChange={(event) => {
                    write.reset();
                    setChosen(
                      event.target.checked
                        ? [...chosen, role.id]
                        : chosen.filter((id) => id !== role.id),
                    );
                  }}
                />
                <span
                  className="office-team-discord__dot"
                  style={role.color ? { background: role.color } : undefined}
                  aria-hidden
                />
                <span className="office-team-discord__who">
                  <b>@{role.name}</b>
                  {meta && <small>{meta}</small>}
                  {silent && (
                    <>
                      <small className="office-team-discord__warn">
                        {cantRing(role.name)}
                      </small>
                      <small>{ringFix(role.name)}</small>
                    </>
                  )}
                </span>
              </label>
              {silent && (
                <Button
                  variant="quiet"
                  disabled={checking}
                  aria-busy={checking}
                  onClick={() => void checkAgain()}
                >
                  {CHECK_AGAIN}
                </Button>
              )}
              {evidence && (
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
                        setChosen((ids) => ids.filter((id) => id !== role.id)),
                    )
                  }
                >
                  Dismiss
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {review && !stale && (
        <ConfirmDialog
          title={
            review === "clear"
              ? `Clear roles for ${team.name}?`
              : taken.length === 1
                ? `Move ${names(taken)} to ${team.name}?`
                : `Move ${taken.length} roles to ${team.name}?`
          }
          confirm={review === "clear" ? "Clear roles" : move}
          cancel={review === "clear" ? "Keep roles" : "Back"}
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
            <p>
              {current.length
                ? `${team.name} loses ${names(current)} and keeps no role.`
                : `${team.name} keeps no role.`}
            </p>
          ) : (
            losing.map((holder) => {
              const left = holder.role_ids.filter(
                (id) => !chosen.includes(id) && roleName(data, id),
              );
              const off = taken.filter((id) => holder.role_ids.includes(id));
              return (
                <p key={holder.id}>
                  {`${holder.name} loses ${names(off)} and keeps ${left.length ? names(left) : "no role"}.`}
                </p>
              );
            })
          )}
        </ConfirmDialog>
      )}
    </OfficePane>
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

export function TeamChannel({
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
  const [opened] = useState(preselect ?? link.channelId ?? "");
  const [chosen, setChosen] = useState(opened);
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
  const label = (id: string | null) => {
    if (!id) return "";
    const name = channelName(data, id);
    return name ? `#${name}` : "Deleted channel";
  };
  const original = link.channelId && channelName(data, link.channelId);
  const current = original ? `#${original}` : "";
  const gone = !!data.channels && !!link.channelId && !original;
  const valid = !!selected && chosen !== link.channelId;
  const update = (value: string) => {
    setExpected(link.stamp);
    setConfirming(undefined);
    setChosen(value);
    write.reset();
  };
  const posts = `${team.name} posts in #${selected?.name}`;
  const readers =
    selected &&
    readsToo(
      selected.name,
      selected.state === "public",
      selected.viewRoleIds
        .filter((id) => !team.role_ids.includes(id))
        .map((id) => roleName(data, id) ?? "")
        .filter(Boolean),
    );
  const save = () => {
    if (other || link.posts || selected?.state !== "ok") setConfirming("move");
    else void run({ ...base, channelId: chosen, move: false }, posts);
  };
  const clearing = confirming === "clear";
  const theirs = holder(chosen)?.posts ?? 0;
  return (
    <OfficePane
      title={`${team.name} channel`}
      onClose={onClose}
      busy={busy}
      unsaved={chosen !== opened}
      refusal={!stale && !confirming && write.error?.message}
      footer={
        <>
          {link.channelId ? (
            <Button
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
            aria-busy={busy}
            disabled={busy || stale || !valid}
            onClick={save}
          >
            {other ? "Move channel" : "Save"}
          </Button>
        </>
      }
    >
      <Styles href={css} />
      {stale && (
        <Conflict
          title="Somebody changed this channel"
          saved={label(link.channelId)}
          mine={label(chosen)}
          reset={() => update(link.channelId ?? "")}
          keep={() => update(chosen)}
        />
      )}
      {data.channels ? (
        <>
          {gone && (
            <div className="office-team-discord__state">
              <Notice tone="warning">The channel was deleted in Discord</Notice>
            </div>
          )}
          {chosen && !selected && chosen !== link.channelId && (
            <div className="office-team-discord__state">
              <Notice tone="warning">
                The selected channel is unavailable
              </Notice>
            </div>
          )}
          <Search
            what="channels"
            query={query}
            onChange={setQuery}
            none={!options.length}
          />
          <ul className="office-team-discord__rows" aria-label="Channels">
            {options.map((channel) => {
              const why = reasonsOf(channel);
              const meta = [
                link.channelId === channel.id && "Current",
                holderTeam(channel.id)?.name,
                channel.forum &&
                  (chosen === channel.id ? FORUM_POSTS : FORUM_KIND),
                why.length ? reasons(why) : "",
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <li key={channel.id}>
                  <label>
                    <input
                      type="radio"
                      name="team-channel"
                      checked={chosen === channel.id}
                      disabled={busy}
                      onChange={() => {
                        write.reset();
                        setChosen(channel.id);
                      }}
                    />
                    <span className="office-team-discord__who">
                      <b>#{channel.name}</b>
                      {meta && <small>{meta}</small>}
                      {chosen === channel.id && readers && (
                        <small className="office-team-discord__warn">
                          {readers}
                        </small>
                      )}
                    </span>
                    {channel.state === "public" ? (
                      <StatusBadge status="public" />
                    ) : channel.state === "no-access" ? (
                      <StatusBadge status="no-access" />
                    ) : null}
                  </label>
                  {suggested.has(channel.id) && (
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
                          () => {},
                        )
                      }
                    >
                      Dismiss
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <Failure error={couldntLoad("channels")} retry={retry} />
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
              ? "Clear channel"
              : link.posts
                ? "Move posts"
                : other
                  ? "Move channel"
                  : "Link channel"
          }
          cancel={clearing ? "Keep channel" : "Back"}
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
              ? run({ ...base, channelId: null }, `${team.name} has no channel`)
              : run({ ...base, channelId: chosen, move: !!other }, posts))
          }
        >
          {clearing ? (
            <>
              {current && <p>{`${team.name} leaves ${current}.`}</p>}
              {link.posts > 0 && (
                <p>
                  {`${plural(link.posts, "scheduled post")} ${link.posts === 1 ? "has" : "have"} no channel.`}
                </p>
              )}
            </>
          ) : (
            <>
              {link.posts > 0 ? (
                <p>
                  {`${plural(link.posts, "scheduled post")} ${link.posts === 1 ? "moves" : "move"} from ${current || "a deleted channel"}.`}
                </p>
              ) : (
                current && <p>{`${team.name} leaves ${current}.`}</p>
              )}
              {other && (
                <p>
                  {`${other.name} loses #${selected?.name}${theirs ? `, with ${plural(theirs, "scheduled post")}` : ""}.`}
                </p>
              )}
              {readers && <Notice tone="warning">{readers}</Notice>}
              {selected?.state === "no-access" && (
                <Notice tone="warning">
                  Sharpen can’t post in this channel.
                </Notice>
              )}
            </>
          )}
        </ConfirmDialog>
      )}
    </OfficePane>
  );
}

import { useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  acceptMatches,
  JOIN_RECORDS,
  linkAccountReplaces,
  linkAccountTitle,
  OPEN_IN_DISCORD,
  PLAYER_ADD,
  PLAYER_REMOVE,
  removePlayerTitle,
  UNDO_MERGE,
  UNLINK_LEAGUE,
  undoMergeBody,
  undoMergeTitle,
} from "../../src/copy";
import type { PlayerRow, playersView, Status } from "../../src/team/players";
import { Crest, JerseyDisc, useChangeMotion } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import {
  EmptyRowMenu,
  FilterBar,
  ListRow,
  PageActions,
  RowList,
} from "../list";
import { RowMenu, RowMenuItem } from "../row-menu";
import {
  type BadgeState,
  Button,
  ConfirmDialog,
  Empty,
  Form,
  Modal,
  PageHeading,
  Panel,
  Pending,
  SelectField,
  Sheet,
  StatusBadge,
  toast,
  when,
} from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import { AddPlayer } from "./add-player";
import { JoinPlayers } from "./join-players";
import { ImportPositions } from "./positions-import";

type View = NonNullable<ReturnType<typeof playersView>> & {
  /** What the teams' league sources offer: `roster` is whether any reads rosters. */
  league: { roster: boolean };
  csrf: string;
  timeZone: string;
  guildId: string;
};
type Suggestion = PlayerRow["suggestions"][number];
type LeaguePlayer = PlayerRow["links"][number];
type TeamRef = View["teams"][number];
type Account = View["accounts"][number];
type MergeField = "name" | "number" | "team";
const MERGE_FIELDS: { field: MergeField; label: string }[] = [
  { field: "name", label: "Name" },
  { field: "number", label: "Number" },
  { field: "team", label: "Team" },
];

/** Only exceptions and outcomes get a badge; Review and League only are the ordinary states of a row. */
const STATUS_BADGE: Partial<Record<Status, BadgeState>> = {
  conflict: "conflict",
  "not-on-league": "not-on-league",
  ignored: "ignored",
};
/** Every badge a player has: the sheet shows all of them. */
function playerBadges(row: PlayerRow): BadgeState[] {
  const status = row.status ? STATUS_BADGE[row.status] : undefined;
  return [
    ...(status ? [status] : []),
    ...(row.suspended
      ? (["suspended"] as const)
      : row.likely
        ? (["likely-suspension"] as const)
        : []),
  ];
}
/** A row shows the one that matters most: what the reader must act on first. */
function rowBadge(row: PlayerRow): BadgeState | null {
  const all = playerBadges(row);
  return all.find((state) => state === "conflict") ?? all.at(-1) ?? null;
}
function PlayerBadges({ row }: { row: PlayerRow }) {
  const badges = playerBadges(row);
  if (!badges.length) return null;
  return (
    <span className="actions player-badges">
      {badges.map((state) => (
        <StatusBadge key={state} status={state} />
      ))}
    </span>
  );
}
/** The statuses that come from reading a league roster: without a source that does, there is nothing to filter by. */
const FROM_ROSTER = ["review", "conflict", "league-only", "not-on-league"];
const STATUS_OPTIONS = [
  { value: "review", label: "Review" },
  { value: "conflict", label: "Conflict" },
  { value: "league-only", label: "League only" },
  { value: "not-on-league", label: "Not on league" },
  { value: "suspended", label: "Suspended" },
  { value: "likely", label: "Likely suspension" },
  { value: "ignored", label: "Ignored" },
];
const SHARED: Record<string, string> = {
  name: "name",
  number: "number",
  role: "role",
};
/** Why a league player is suggested, in words: "Same name and number". */
const reasons = (evidence: string[]) => {
  const shared = evidence.flatMap((item) => SHARED[item] ?? []);
  const same = shared.length
    ? `Same ${
        shared.length > 1
          ? `${shared.slice(0, -1).join(", ")} and ${shared.at(-1)}`
          : shared[0]
      }`
    : "";
  return [same, evidence.includes("last-season") ? "Played last season" : ""]
    .filter(Boolean)
    .join(" · ");
};
const PAGE = 100;

export function PlayersPage() {
  const { guild } = useWorkspace();
  const [team, setTeam] = useState("");
  const search = useSearch({ strict: false });
  const [status, setStatus] = useState(search.status ?? "");
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-players", team, status],
    queryFn: ({ signal }) =>
      get<View>("/api/team/players", {
        guild,
        signal,
        values: { team, status },
      }),
    placeholderData: (previous) =>
      previous?.guildId === guild ? previous : undefined,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isPending) {
    return (
      <>
        <PageHeading title="Players" />
        <Pending page />
      </>
    );
  }
  if (query.isError && query.data === undefined)
    return (
      <>
        <PageHeading title="Players" />
        <QueryFailure error={query.error} retry={() => void query.refetch()} />
      </>
    );
  return (
    <QueryContent query={query}>
      {(data) => (
        <Players
          key={guild}
          filtering={query.isPlaceholderData}
          data={data}
          team={team}
          setTeam={setTeam}
          status={status}
          setStatus={setStatus}
        />
      )}
    </QueryContent>
  );
}

function Players({
  filtering,
  data,
  team,
  setTeam,
  status,
  setStatus,
}: {
  data: View;
  filtering: boolean;
  team: string;
  setTeam: (value: string) => void;
  status: string;
  setStatus: (value: string) => void;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [joining, setJoining] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const teams = useMemo(
    () => new Map(data.teams.map((item) => [item.id, item])),
    [data.teams],
  );
  const needle = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      data.players.filter(
        (row) =>
          !needle ||
          row.name.toLowerCase().includes(needle) ||
          (row.discord?.name ?? "").toLowerCase().includes(needle) ||
          (row.number === needle.replace(/^#/, "") && row.number !== "") ||
          row.links.some((link) => link.name.toLowerCase().includes(needle)) ||
          row.suggestions.some((s) => s.name.toLowerCase().includes(needle)),
      ),
    [data.players, needle],
  );
  const visible = shown.slice(0, page * PAGE);
  const withTeam = data.teams.length > 1 && team === "";
  const pickable = visible.filter((row) => row.personId);
  const chosen = visible.filter((row) => row.personId && selected.has(row.key));
  const allChosen =
    pickable.length > 0 && pickable.every((row) => selected.has(row.key));
  const count = useChangeMotion<HTMLElement>(chosen.length, "count");
  const all = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (all.current)
      all.current.indeterminate = !allChosen && chosen.length > 0;
  }, [allChosen, chosen.length]);
  const run = (payload: object, done?: () => void) =>
    write.mutate(payload, {
      onSuccess: (result) => {
        const message = (result as { message?: string }).message;
        toast(message || "Saved.");
        done?.();
      },
      onError: (error) => toast(error.message, "error"),
    });
  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const openRow = data.players.find((row) => row.key === open);
  const joinRow = data.players.find((row) => row.key === joining);
  const teamName = (id: string) => teams.get(id)?.name ?? "";
  const canMatch = chosen.some((row) => row.suggestions.length > 0);
  const selectedAction = (action: "player-link" | "player-dismiss") =>
    run(
      {
        action,
        items: chosen.map(({ personId }) => ({ personId })),
      },
      () => setSelected(new Set()),
    );
  const filtered = Boolean(needle || team || status);
  return (
    <>
      <PageHeading title="Players">
        <PageActions
          primary={
            data.strong.count > 0 ? (
              <Button
                variant="primary"
                disabled={write.isPending}
                onClick={() => setConfirming(true)}
              >
                {acceptMatches(data.strong.count)}
              </Button>
            ) : data.manager && data.teams.length > 0 ? (
              <Button variant="primary" onClick={() => setAdding(true)}>
                {PLAYER_ADD}
              </Button>
            ) : undefined
          }
        >
          {data.manager && data.strong.count > 0 && data.teams.length > 0 && (
            <RowMenuItem onClick={() => setAdding(true)}>
              {PLAYER_ADD}
            </RowMenuItem>
          )}
          {data.manager && (
            <RowMenuItem onClick={() => setImporting(true)}>
              Import positions
            </RowMenuItem>
          )}
        </PageActions>
      </PageHeading>
      <div data-tour="players-filters">
        <FilterBar
          search={{
            placeholder: "Search players",
            value: search,
            onChange: (value) => {
              setSearch(value);
              setSelected(new Set());
              setPage(1);
            },
          }}
          selects={[
            ...(data.teams.length > 1
              ? [
                  {
                    label: "Team",
                    value: team,
                    onChange: (value: string) => {
                      setTeam(value);
                      setSelected(new Set());
                      setPage(1);
                    },
                    empty: "All teams",
                    options: [
                      ...data.teams.map((item) => ({
                        value: item.id,
                        label: item.name,
                        content: <TeamName team={item} />,
                      })),
                      { value: "none", label: "No team" },
                    ],
                    renderValue: (value: string) => {
                      const picked = teams.get(value);
                      if (picked) return <TeamName team={picked} />;
                      return (
                        <span>
                          {value === "none" ? "No team" : "All teams"}
                        </span>
                      );
                    },
                  },
                ]
              : []),
            {
              label: "Status",
              value: status,
              onChange: (value) => {
                setStatus(value);
                setSelected(new Set());
                setPage(1);
              },
              empty: "All",
              options: STATUS_OPTIONS.filter(
                (option) =>
                  data.league.roster || !FROM_ROSTER.includes(option.value),
              ),
            },
          ]}
        />
      </div>
      <Panel className="players">
        {filtering ? (
          <Pending />
        ) : visible.length === 0 ? (
          <Empty
            action={
              filtered ? (
                <Button
                  onClick={() => {
                    setSearch("");
                    setTeam("");
                    setStatus("");
                    setSelected(new Set());
                    setPage(1);
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {filtered ? "No matching players." : "No players."}
          </Empty>
        ) : (
          <>
            <div className="selection-bar">
              <label className="selection-label">
                <span className="list-row__check">
                  <input
                    type="checkbox"
                    ref={all}
                    aria-label="Select all players"
                    checked={allChosen}
                    disabled={pickable.length === 0}
                    onChange={() =>
                      setSelected(
                        allChosen
                          ? new Set()
                          : new Set(pickable.map((row) => row.key)),
                      )
                    }
                  />
                </span>
                <strong ref={count} role="status">
                  {chosen.length > 0
                    ? `${chosen.length} selected`
                    : "Select all"}
                </strong>
              </label>
              {chosen.length > 0 && (data.manager || canMatch) && (
                <RowMenu label="Selected players" disabled={write.isPending}>
                  {canMatch && (
                    <RowMenuItem onClick={() => selectedAction("player-link")}>
                      Confirm
                    </RowMenuItem>
                  )}
                  {canMatch && (
                    <RowMenuItem
                      onClick={() => selectedAction("player-dismiss")}
                    >
                      Dismiss
                    </RowMenuItem>
                  )}
                  {data.manager && (
                    <RowMenuItem
                      onClick={() =>
                        run(
                          {
                            action: "player-ignore",
                            subjects: chosen.map(
                              (row) => `person:${row.personId}`,
                            ),
                            clear: status === "ignored",
                          },
                          () => setSelected(new Set()),
                        )
                      }
                    >
                      {status === "ignored" ? "Unignore" : "Ignore"}
                    </RowMenuItem>
                  )}
                </RowMenu>
              )}
            </div>
            <RowList
              label="Players"
              cells={{ check: true, lead: true, badge: true, last: true }}
            >
              {visible.map((row) => (
                <PlayerLine
                  key={row.key}
                  row={row}
                  teamText={
                    withTeam
                      ? [...new Set([...row.teams, ...row.leagueTeams])]
                          .map(teamName)
                          .filter(Boolean)
                          .join(", ")
                      : null
                  }
                  checked={selected.has(row.key)}
                  onToggle={() => toggle(row.key)}
                  onOpen={() => setOpen(row.key)}
                  onJoin={
                    data.manager && row.personId
                      ? () => setJoining(row.key)
                      : undefined
                  }
                />
              ))}
            </RowList>
          </>
        )}
        {!filtering && shown.length > visible.length && (
          <div className="actions table-more">
            <Button onClick={() => setPage(page + 1)}>Show more</Button>
          </div>
        )}
      </Panel>
      {data.manager && importing && (
        <ImportPositions
          guild={guild}
          csrf={data.csrf}
          onClose={() => setImporting(false)}
        />
      )}
      {data.manager && adding && data.teams.length > 0 && (
        <AddPlayer
          guild={guild}
          csrf={data.csrf}
          teams={data.teams}
          selectedTeam={teams.get(team)?.id}
          onClose={() => setAdding(false)}
        />
      )}
      {confirming && data.strong.count > 0 && (
        <ConfirmDialog
          title={`${acceptMatches(data.strong.count)}?`}
          confirm="Accept"
          busy={write.isPending}
          error={write.error}
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            run({ action: "player-confirm-strong" }, () => setConfirming(false))
          }
        >
          <p>
            {data.strong.teams
              .map((item) => `${item.name} ${item.count}`)
              .join(" · ")}
          </p>
        </ConfirmDialog>
      )}
      {data.manager && joinRow && (
        <JoinPlayers
          guild={guild}
          csrf={data.csrf}
          row={joinRow}
          onClose={() => setJoining(null)}
        />
      )}
      {openRow && (
        <PlayerSheet
          row={openRow}
          data={data}
          teams={teams}
          busy={write.isPending}
          run={run}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function TeamCrest({
  team,
  displayName,
}: {
  team?: TeamRef;
  displayName?: string | null;
}) {
  return team ? (
    <Crest
      team={{
        name: displayName || team.name,
        logoUrl: team.logo_emoji_id
          ? `/team-logos/${team.logo_emoji_id}.png`
          : null,
      }}
      size={22}
      decorative
    />
  ) : null;
}

function TeamName({ team }: { team: TeamRef }) {
  return (
    <span className="logo-name">
      <TeamCrest team={team} />
      {team.name}
    </span>
  );
}

function PlayerLine({
  row,
  teamText,
  checked,
  onToggle,
  onOpen,
  onJoin,
}: {
  row: PlayerRow;
  teamText: string | null;
  checked: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onJoin?: () => void;
}) {
  const name = row.name || row.discord?.name || "Player";
  const badge = rowBadge(row);
  return (
    <ListRow
      name={name}
      meta={playerMeta(row, teamText)}
      open={
        <button type="button" onClick={onOpen}>
          {null}
        </button>
      }
      check={
        <input
          type="checkbox"
          aria-label={`Select ${name}`}
          checked={checked}
          disabled={!row.personId}
          onChange={onToggle}
        />
      }
      lead={<JerseyDisc number={row.number} size={32} />}
      badge={badge && <StatusBadge status={badge} />}
      menu={
        onJoin ? (
          <RowMenu label={`Actions: ${name}`}>
            <RowMenuItem onClick={onJoin}>{JOIN_RECORDS}</RowMenuItem>
          </RowMenu>
        ) : (
          <EmptyRowMenu label={`Actions: ${name}`} />
        )
      }
    />
  );
}

/** Keep the league spelling or number only when it differs from the jersey and title. */
function leagueIdentity(
  row: PlayerRow,
  player: Pick<LeaguePlayer, "name" | "number" | "leagueTeam">,
) {
  return chipText({
    ...player,
    name: player.name === row.name ? "" : player.name,
    number: player.number === row.number ? "" : player.number,
  });
}

function playerMeta(row: PlayerRow, teamText: string | null) {
  const suggestion = row.suggestions[0];
  const league = row.links.length
    ? row.links
        .map((link) => leagueIdentity(row, link))
        .filter(Boolean)
        .join(", ")
    : suggestion
      ? `Suggested: ${leagueIdentity(row, suggestion) || reasons(suggestion.evidence) || "League profile"}`
      : "";
  return [
    ...new Set(
      [
        league,
        teamText,
        row.positions,
        row.discord?.name && row.discord.name !== row.name
          ? `@${row.discord.name}`
          : "",
      ].filter(Boolean),
    ),
  ].join(" · ");
}

function chipText(
  player: Pick<LeaguePlayer, "name" | "number" | "leagueTeam">,
) {
  return [
    [player.name, player.number ? `#${player.number}` : ""]
      .filter(Boolean)
      .join(" "),
    player.leagueTeam ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function PlayerSheet({
  row,
  data,
  teams,
  busy,
  run,
  onClose,
}: {
  row: PlayerRow;
  data: View;
  teams: Map<string, TeamRef>;
  busy: boolean;
  run: (payload: object, done?: () => void) => void;
  onClose: () => void;
}) {
  const [moving, setMoving] = useState<Suggestion | null>(null);
  const [unlinking, setUnlinking] = useState<string | null>(null);
  const [merging, setMerging] = useState<Account | null>(null);
  const [unmerging, setUnmerging] = useState(false);
  const [linking, setLinking] = useState<Account | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(
    null,
  );
  const name = row.name || row.discord?.name || "Player";
  const personId = row.personId;
  const leagueOnly = !personId;
  const target = row.links[0]?.ref;
  const accounts = data.accounts.filter((a) => a.personId !== personId);
  const linkAccount = (discordId: string) => {
    const account = accounts.find((a) => a.discordId === discordId);
    if (!account) return;
    if (personId) setMerging(account);
    else if (target) setLinking(account);
  };
  const replaced = linking
    ? linking.leagueLinks[target?.split(":").slice(0, 2).join(":") ?? ""]
    : undefined;
  const membership = row.teams
    .filter((id) => !row.removable.some((team) => team.id === id))
    .map((id) => teams.get(id)?.name)
    .filter(Boolean);
  const profile = [
    row.positions,
    row.discord?.name && row.discord.name !== name
      ? `@${row.discord.name}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const events = [
    ...row.passedOver.map((item) => ({
      key: `${item.at}-${item.target}-${item.chosen}`,
      at: item.at,
      label: `Passed over for ${item.chosen} by ${item.by}`,
    })),
    ...row.history.map((item) => ({
      key: `${item.at}-${item.subject}-${item.after}`,
      at: item.at,
      label:
        item.subject === "merge"
          ? item.after
            ? "Merged"
            : "Unlinked account"
          : item.after
            ? "Linked"
            : "Unlinked",
    })),
  ].sort((a, b) => b.at - a.at);
  return (
    <Sheet title={name} onClose={onClose} busy={busy}>
      {(row.number ||
        profile ||
        membership.length > 0 ||
        playerBadges(row).length > 0) && (
        <div className="player-identity">
          {row.number && <JerseyDisc number={row.number} size={48} />}
          <div className="record-label">
            {membership.length > 0 && <strong>{membership.join(", ")}</strong>}
            {profile && <span>{profile}</span>}
            <PlayerBadges row={row} />
          </div>
        </div>
      )}
      {row.links.map((link) => (
        <div className="history-row player-pick" key={link.ref}>
          <span className="logo-name">
            <TeamCrest
              team={link.teamId ? teams.get(link.teamId) : undefined}
              displayName={link.leagueTeam}
            />
            {leagueIdentity(row, link)}
          </span>
          <span className="actions">
            {link.url && (
              <a
                className="button button--quiet"
                href={link.url}
                target="_blank"
                rel="noreferrer"
              >
                League profile
              </a>
            )}
            {data.manager && personId && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => setUnlinking(link.ref)}
              >
                {UNLINK_LEAGUE}
              </Button>
            )}
          </span>
        </div>
      ))}
      {row.merge && (
        <div className="history-row player-pick">
          <span>{row.merge.name || "Discord account"}</span>
          <span className="actions">
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => setUnmerging(true)}
            >
              {UNDO_MERGE}
            </Button>
          </span>
        </div>
      )}
      {row.removable.map((team) => (
        <div className="history-row player-pick" key={team.id}>
          <span>{team.name}</span>
          <span className="actions">
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => setRemoving(team)}
            >
              {PLAYER_REMOVE}
            </Button>
          </span>
        </div>
      ))}
      {data.manager && !row.discord && accounts.length > 0 && (
        <SelectField
          label="Link account"
          options={accounts.map((a) => ({
            value: a.discordId,
            label: a.number ? `${a.name} #${a.number}` : a.name,
          }))}
          value=""
          empty="Choose an account"
          disabled={busy}
          onValueChange={linkAccount}
        />
      )}
      {row.suggestions.map((s) => (
        <div className="history-row player-pick" key={s.ref}>
          <span className="record-label">
            <strong className="logo-name">
              <TeamCrest
                team={s.teamId ? teams.get(s.teamId) : undefined}
                displayName={s.leagueTeam}
              />
              {leagueIdentity(row, s)}
            </strong>
            <span>
              {[
                reasons(s.evidence),
                s.claim ? "Claimed" : "",
                s.holder ? `Linked to ${s.holder.name}` : "",
                ...s.others.map((other) => `Also ${other.name}`),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span className="actions">
            {s.url && (
              <a
                className="button button--quiet"
                href={s.url}
                target="_blank"
                rel="noreferrer"
              >
                League profile
              </a>
            )}
            <Button
              disabled={busy}
              onClick={() =>
                run({
                  action: "player-dismiss",
                  items: [{ personId, targetRef: s.ref }],
                })
              }
            >
              {s.claim ? "Decline" : "Dismiss"}
            </Button>
            {s.holder ? (
              data.manager && (
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => setMoving(s)}
                >
                  Move link
                </Button>
              )
            ) : (
              <Button
                variant="primary"
                disabled={busy}
                onClick={() =>
                  run(
                    {
                      action: "player-link",
                      items: [{ personId, targetRef: s.ref }],
                    },
                    onClose,
                  )
                }
              >
                Confirm
              </Button>
            )}
          </span>
        </div>
      ))}
      {leagueOnly && data.manager && row.candidates.length > 0 && (
        <p>
          Possible matches: {row.candidates.map((item) => item.name).join(", ")}
        </p>
      )}
      {leagueOnly && target && (
        <div className="actions">
          {(data.manager || !row.contested) && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                run({ action: "player-add", targetRef: target }, onClose)
              }
            >
              Add as player
            </Button>
          )}
          {data.manager && (
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() =>
                run(
                  {
                    action: "player-ignore",
                    subjects: [`league:${target}`],
                    clear: row.status === "ignored",
                  },
                  onClose,
                )
              }
            >
              {row.status === "ignored" ? "Unignore" : "Ignore"}
            </Button>
          )}
        </div>
      )}
      {personId && data.manager && (
        <div className="actions">
          {row.discord && (
            <a
              className="button button--secondary"
              href={`https://discord.com/users/${row.discord.id}`}
              target="_blank"
              rel="noreferrer"
            >
              {OPEN_IN_DISCORD}
            </a>
          )}
          {row.status === "not-on-league" || row.keep ? (
            <Button
              disabled={busy}
              onClick={() =>
                run(
                  {
                    action: "player-ignore",
                    subjects: [`person:${personId}`],
                    flag: "non-league",
                    clear: row.keep,
                  },
                  onClose,
                )
              }
            >
              {row.keep ? "Stop keeping" : "Keep"}
            </Button>
          ) : null}
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() =>
              run(
                {
                  action: "player-ignore",
                  subjects: [`person:${personId}`],
                  clear: row.status === "ignored",
                },
                onClose,
              )
            }
          >
            {row.status === "ignored" ? "Unignore" : "Ignore"}
          </Button>
        </div>
      )}
      {events.length > 0 && (
        <RowList label="History" cells={{}}>
          {events.map((event) => (
            <ListRow
              key={event.key}
              name={event.label}
              meta={when(event.at / 1000, data.timeZone)}
            />
          ))}
        </RowList>
      )}
      {unlinking && (
        <ConfirmDialog
          title={`${UNLINK_LEAGUE} ${name} from the league?`}
          confirm={UNLINK_LEAGUE}
          tone="danger"
          busy={busy}
          onClose={() => setUnlinking(null)}
          onConfirm={() =>
            run(
              { action: "player-unlink", personId, targetRef: unlinking },
              () => {
                setUnlinking(null);
                onClose();
              },
            )
          }
        />
      )}
      {merging && personId && (
        <MergeModal
          account={merging}
          row={row}
          busy={busy}
          onClose={() => setMerging(null)}
          onMerge={(fields) =>
            run(
              {
                action: "player-merge",
                personId,
                discordId: merging.discordId,
                fields,
              },
              () => {
                setMerging(null);
                onClose();
              },
            )
          }
        />
      )}
      {linking && target && (
        <ConfirmDialog
          title={linkAccountTitle(linking.name || "the account", name)}
          confirm="Link"
          busy={busy}
          onClose={() => setLinking(null)}
          onConfirm={() =>
            run(
              {
                action: "player-link",
                items: [{ personId: linking.personId, targetRef: target }],
              },
              () => {
                setLinking(null);
                onClose();
              },
            )
          }
        >
          {replaced && <p>{linkAccountReplaces(replaced)}</p>}
        </ConfirmDialog>
      )}
      {removing && personId && (
        <ConfirmDialog
          title={removePlayerTitle(name)}
          confirm={PLAYER_REMOVE}
          tone="danger"
          busy={busy}
          onClose={() => setRemoving(null)}
          onConfirm={() =>
            run(
              { action: "player-remove", personId, teamId: removing.id },
              () => {
                setRemoving(null);
                onClose();
              },
            )
          }
        />
      )}
      {unmerging && row.merge && (
        <ConfirmDialog
          title={undoMergeTitle(row.merge.name || "the account")}
          confirm={UNDO_MERGE}
          tone="danger"
          busy={busy}
          onClose={() => setUnmerging(false)}
          onConfirm={() =>
            run(
              {
                action: "player-account-unlink",
                discordId: row.merge?.discordId,
              },
              () => {
                setUnmerging(false);
                onClose();
              },
            )
          }
        >
          <p>{undoMergeBody(row.merge.name || "The account")}</p>
        </ConfirmDialog>
      )}
      {moving && (
        <ConfirmDialog
          title={`Move ${chipText(moving)}?`}
          confirm="Move link"
          cancel="Keep current"
          tone="danger"
          busy={busy}
          onClose={() => setMoving(null)}
          onConfirm={() =>
            run(
              {
                action: "player-link",
                items: [{ personId, targetRef: moving.ref }],
                move: true,
              },
              () => {
                setMoving(null);
                onClose();
              },
            )
          }
        >
          <p>Unlinks {moving.holder?.name}.</p>
        </ConfirmDialog>
      )}
    </Sheet>
  );
}

/** Merge profiles (design 6.5): one choice per field that differs, the account holder's value first. */
function MergeModal({
  account,
  row,
  busy,
  onClose,
  onMerge,
}: {
  account: Account;
  row: PlayerRow;
  busy: boolean;
  onClose: () => void;
  onMerge: (fields: Partial<Record<MergeField, "account" | "player">>) => void;
}) {
  const player: Record<MergeField, string> = {
    name: row.name,
    number: row.number,
    team: row.team,
  };
  const differ = MERGE_FIELDS.filter(
    ({ field }) =>
      account[field] && player[field] && account[field] !== player[field],
  );
  const [fields, setFields] = useState<
    Partial<Record<MergeField, "account" | "player">>
  >(() => Object.fromEntries(differ.map(({ field }) => [field, "account"])));
  return (
    <Modal
      title="Merge profiles"
      busy={busy}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="merge-profiles"
          variant="primary"
          disabled={busy}
        >
          Merge
        </Button>
      }
    >
      <Form
        id="merge-profiles"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          onMerge(fields);
        }}
      >
        {differ.map(({ field, label }) => (
          <fieldset className="work-choice" key={field}>
            <legend>{label}</legend>
            {(["account", "player"] as const).map((side) => (
              <label className="work-option" key={side}>
                <input
                  type="radio"
                  name={field}
                  value={side}
                  checked={fields[field] === side}
                  onChange={() => setFields({ ...fields, [field]: side })}
                />
                {side === "account" ? account[field] : player[field]}
              </label>
            ))}
          </fieldset>
        ))}
      </Form>
    </Modal>
  );
}

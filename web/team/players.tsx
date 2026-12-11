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
import { JerseyDisc } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import {
  EmptyRowMenu,
  FilterBar,
  ListRow,
  PageActions,
  RowList,
} from "../list";
import { RowMenu, RowMenuItem } from "../row-menu";
import { TeamLogo } from "../teams";
import {
  type BadgeState,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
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
    ...(row.suspended ? (["suspended"] as const) : []),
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
    placeholderData: (previous) => previous,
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
        <Failure
          error={query.error}
          retry={
            query.error instanceof ApiError && query.error.status < 500
              ? undefined
              : () => void query.refetch()
          }
        />
      </>
    );
  return (
    <QueryContent query={query}>
      {(data) => (
        <Players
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
  data,
  team,
  setTeam,
  status,
  setStatus,
}: {
  data: View;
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
          row.number === needle ||
          row.links.some((link) => link.name.toLowerCase().includes(needle)) ||
          row.suggestions.some((s) => s.name.toLowerCase().includes(needle)),
      ),
    [data.players, needle],
  );
  const visible = shown.slice(0, page * PAGE);
  const withTeam = data.teams.length > 1;
  const pickable = visible.filter((row) => row.personId);
  const chosen = data.players.filter(
    (row) => row.personId && selected.has(row.key),
  );
  const allChosen =
    pickable.length > 0 && pickable.every((row) => selected.has(row.key));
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
        <div className="selection-bar">
          <input
            type="checkbox"
            ref={all}
            aria-label="Select all players"
            checked={allChosen}
            disabled={pickable.length === 0}
            onChange={() =>
              setSelected(
                allChosen ? new Set() : new Set(pickable.map((row) => row.key)),
              )
            }
          />
          <strong role="status">
            {chosen.length > 0 ? `${chosen.length} selected` : "Select all"}
          </strong>
          {chosen.length > 0 && data.manager && (
            <Button
              variant="quiet"
              disabled={write.isPending}
              onClick={() =>
                run(
                  {
                    action: "player-ignore",
                    subjects: chosen.map((row) => `person:${row.personId}`),
                  },
                  () => setSelected(new Set()),
                )
              }
            >
              Ignore
            </Button>
          )}
          {chosen.length > 0 && (
            <Button
              disabled={write.isPending}
              onClick={() =>
                run(
                  {
                    action: "player-dismiss",
                    items: chosen.map((row) => ({ personId: row.personId })),
                  },
                  () => setSelected(new Set()),
                )
              }
            >
              Dismiss
            </Button>
          )}
          {chosen.length > 0 && (
            <Button
              variant="primary"
              disabled={write.isPending}
              onClick={() =>
                run(
                  {
                    action: "player-link",
                    items: chosen.map((row) => ({ personId: row.personId })),
                  },
                  () => setSelected(new Set()),
                )
              }
            >
              Confirm
            </Button>
          )}
        </div>
        {visible.length === 0 ? (
          <Empty>No players.</Empty>
        ) : (
          <RowList
            label="Players"
            cells={{ check: true, lead: true, badge: true, last: true }}
          >
            {visible.map((row) => (
              <PlayerLine
                key={row.key}
                row={row}
                teams={teams}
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
        )}
        {shown.length > visible.length && (
          <div className="actions table-more">
            <Button onClick={() => setPage(page + 1)}>Show more</Button>
          </div>
        )}
      </Panel>
      {importing && (
        <ImportPositions
          guild={guild}
          csrf={data.csrf}
          onClose={() => setImporting(false)}
        />
      )}
      {adding && (
        <AddPlayer
          guild={guild}
          csrf={data.csrf}
          teams={data.teams}
          onClose={() => setAdding(false)}
        />
      )}
      {confirming && (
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
      {joinRow && (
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

/** A team's logo, or nothing: no placeholder is drawn on every row. */
function Logo({ id, size }: { id?: string | null; size: number }) {
  return id ? <TeamLogo id={id} size={size} /> : null;
}

function TeamName({ team }: { team: TeamRef }) {
  return (
    <span className="logo-name">
      <Logo id={team.logo_emoji_id} size={20} />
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
  teams: Map<string, TeamRef>;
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
      lead={
        row.number ? (
          <JerseyDisc number={row.number} size={32} />
        ) : (
          <span className="jersey-slot" aria-hidden />
        )
      }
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

/** The one dim line: the league player or suggestion, the team on a server with several, the positions, the Discord name. */
function playerMeta(row: PlayerRow, teamText: string | null) {
  const league = row.links.length
    ? row.links.map(chipText).join(", ")
    : row.suggestions[0]
      ? [
          `Suggested: ${chipText(row.suggestions[0])}`,
          reasons(row.suggestions[0].evidence),
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  return [
    league,
    teamText,
    row.positions,
    row.discord?.name ? `@${row.discord.name}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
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
  return (
    <Sheet title={name} onClose={onClose} busy={busy}>
      <PlayerBadges row={row} />
      {row.links.map((link) => (
        <div className="history-row player-pick" key={link.ref}>
          <span className="logo-name">
            <Logo
              id={link.teamId ? teams.get(link.teamId)?.logo_emoji_id : null}
              size={20}
            />
            {chipText(link)}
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
              <Logo
                id={s.teamId ? teams.get(s.teamId)?.logo_emoji_id : null}
                size={20}
              />
              {chipText(s)}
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
      {row.positions && (
        <p>
          <span className="muted">Positions</span> {row.positions}
        </p>
      )}
      {row.passedOver.length > 0 && (
        <div className="record-list">
          {row.passedOver.map((item) => (
            <div className="history-row" key={`${item.at}-${item.chosen}`}>
              <span>{`Passed over for ${item.chosen} by ${item.by}`}</span>
              <span className="muted">{when(item.at / 1000)}</span>
            </div>
          ))}
        </div>
      )}
      {row.history.length > 0 ? (
        <div className="record-list">
          {row.history.map((item) => (
            <div className="history-row" key={`${item.at}-${item.after}`}>
              <span>
                {item.subject === "merge"
                  ? item.after
                    ? "Merged"
                    : "Unlinked account"
                  : item.after
                    ? "Linked"
                    : "Unlinked"}
              </span>
              <span className="muted">{when(item.at / 1000)}</span>
            </div>
          ))}
        </div>
      ) : null}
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

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acceptMatches,
  counted,
  JOIN_RECORDS,
  linkAccountReplaces,
  linkAccountTitle,
  OPEN_IN_DISCORD,
  PLAYER_ADD,
  PLAYER_REMOVE,
  REMOVE_PLAYER_NOTE,
  removePlayerTitle,
  UNDO_MERGE,
  UNLINK_LEAGUE,
  undoMergeBody,
  undoMergeTitle,
} from "../../src/copy";
import { keyOf } from "../../src/team/coaching/report-key";
import type { PlayerRow, playersView, Status } from "../../src/team/players";
import { PageSheet } from "../apps/page-actions";
import { JerseyDisc, useChangeMotion } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryFailure } from "../dashboard";
import {
  EmptyRowMenu,
  FilterBar,
  ListRow,
  PageActions,
  RowList,
} from "../list";
import {
  RosterHeading,
  RosterStyles,
  TeamCrest,
  useRosterDenial,
} from "../office-roster";
import { RowMenu, RowMenuItem } from "../row-menu";
import {
  type BadgeState,
  Button,
  ConfirmDialog,
  Empty,
  Form,
  Modal,
  Notice,
  Pending,
  SelectField,
  StatusBadge,
  toast,
  when,
} from "../ui";
import { usePageDetail, usePageQuery } from "../use-page-search";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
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
// League-only keys can contain a name. Resolve their opaque reference
// against this viewer's granted rows, including rows beyond Show more.
const playerRef = (row: PlayerRow) =>
  row.personId ?? `league-${keyOf(row.key)}`;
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

type MatchReview = NonNullable<View["matchReview"]>;
type Bulk = "player-link" | "player-dismiss" | "player-ignore";
type Batch =
  | { kind: "all"; review: MatchReview }
  | { kind: Bulk; rows: PlayerRow[] };
const BATCH_ACTION: Record<Bulk, string> = {
  "player-link": "Confirm",
  "player-dismiss": "Dismiss",
  "player-ignore": "Ignore",
};

const conflict = (row: PlayerRow) =>
  row.status === "conflict" ||
  row.suggestions.length !== 1 ||
  row.suggestions.some(
    (s) =>
      s.holder ||
      s.others.length ||
      row.links.some(
        (link) =>
          leagueKey(link.ref) === leagueKey(s.ref) && link.ref !== s.ref,
      ),
  );
const suggestionRefs = (row: PlayerRow) => row.suggestions.map((s) => s.ref);
const selectionKey = (row: PlayerRow) =>
  JSON.stringify([
    row.key,
    row.name,
    row.number,
    row.teams,
    row.status,
    row.links,
    row.suggestions,
    row.candidates,
  ]);
const playerName = (row: PlayerRow) =>
  row.name || row.discord?.name || "Player";

export function PlayersPage() {
  const { guild, manager } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const team = search.team === "all" ? "" : (search.team ?? "");
  const status =
    STATUS_OPTIONS.find((option) => option.value === search.status)?.value ??
    "";
  const q = search.q ?? "";
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-players", team, status],
    queryFn: async ({ signal }) => {
      const data = await get<View>("/api/team/players", {
        guild,
        signal,
        values: { team, status },
      });
      if (data.guildId !== guild || !data.manager)
        throw new ApiError("Players unavailable.", 403);
      return data;
    },
    enabled: manager,
    placeholderData: (previous) =>
      previous?.guildId === guild && previous.manager ? previous : undefined,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  const invalidTeam =
    !!team &&
    team !== "none" &&
    !query.isPlaceholderData &&
    query.data &&
    !query.data.teams.some((row) => row.id === team);
  const invalidStatus =
    status &&
    FROM_ROSTER.includes(status) &&
    query.data &&
    !query.data.league.roster;
  const apply = useCallback(
    (nextTeam: string, nextStatus: string, text: string, replace = false) =>
      void navigate({
        to: "/players",
        replace,
        search: scopedSearch(search, guild, {
          team: nextTeam || undefined,
          status: nextStatus || undefined,
          q: text || undefined,
        }),
      }),
    [navigate, search, guild],
  );
  useEffect(() => {
    if (invalidTeam || invalidStatus)
      apply(invalidTeam ? "" : team, invalidStatus ? "" : status, q, true);
  }, [invalidTeam, invalidStatus, team, status, q, apply]);
  return (
    <div className="office-directory office-players">
      <RosterStyles />
      {query.isError || !manager ? (
        <>
          <RosterHeading title="Players" />
          <QueryFailure
            error={query.error ?? new Error("Players unavailable.")}
            retry={() => void query.refetch()}
          />
        </>
      ) : query.isPending ? (
        <>
          <RosterHeading title="Players" />
          <Pending page />
        </>
      ) : (
        <Players
          key={`${guild}:${team}:${status}`}
          data={query.data}
          filtering={
            query.isPlaceholderData || !!invalidTeam || !!invalidStatus
          }
          team={team}
          status={status}
          apply={apply}
        />
      )}
    </div>
  );
}

function Players({
  filtering,
  data,
  team,
  status,
  apply,
}: {
  data: View;
  filtering: boolean;
  team: string;
  status: string;
  apply: (
    team: string,
    status: string,
    text: string,
    replace?: boolean,
  ) => void;
}) {
  const { guild } = useWorkspace();
  const route = useSearch({ strict: false });
  const client = useQueryClient();
  const denied = useRosterDenial(guild, "team-players");
  const write = useWrite(guild, data.csrf, "team");
  const { text: search, change: setSearch } = usePageQuery();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const detail = usePageDetail("player");
  const [batch, setBatch] = useState<Batch>();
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
  const visible = filtering ? [] : shown.slice(0, page * PAGE);
  const withTeam = data.teams.length > 1 && team === "";
  const pickable = visible.filter((row) => row.personId);
  const chosen = visible.filter(
    (row) => row.personId && selected.has(selectionKey(row)),
  );
  const allChosen =
    pickable.length > 0 &&
    pickable.every((row) => selected.has(selectionKey(row)));
  const count = useChangeMotion<HTMLElement>(chosen.length, "count");
  const all = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (all.current)
      all.current.indeterminate = !allChosen && chosen.length > 0;
  }, [allChosen, chosen.length]);
  const run = (payload: object, done?: () => void) => {
    if (write.isPending || filtering) return;
    write.mutate(payload, {
      onSuccess: (result) => {
        const message = (result as { message?: string }).message;
        toast(message || "Saved.");
        done?.();
      },
      onError: (error) => {
        if (denied(error)) return;
        if (error instanceof ApiError && error.field === "matches") {
          void client.invalidateQueries({
            queryKey: [...workspaceKey(guild), "team-players"],
          });
        }
      },
    });
  };
  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const openRow =
    !filtering &&
    detail.value &&
    data.players.find((row) => playerRef(row) === detail.value);
  const joinRow = visible.find((row) => row.key === joining);
  useEffect(() => {
    if (!joinRow && joining) setJoining(null);
  }, [joining, joinRow]);
  const teamName = (id: string) => teams.get(id)?.name ?? "";
  const canMatch = chosen.some((row) => row.suggestions.length > 0);
  const review = data.matchReview?.matches.length
    ? data.matchReview
    : undefined;
  const chooseBatch = (kind: Bulk) => {
    write.reset();
    setBatch({
      kind,
      rows: chosen.filter(
        (row) => kind === "player-ignore" || row.suggestions.length,
      ),
    });
  };
  const closeBatch = () => {
    write.reset();
    setBatch(undefined);
  };
  const filtered = Boolean(needle || team || status);
  return (
    <>
      <RosterHeading
        title="Players"
        total={filtering ? undefined : shown.length}
      >
        <PageActions
          primary={
            review ? (
              <Button
                variant="primary"
                disabled={filtering || write.isPending}
                onClick={() => {
                  write.reset();
                  setBatch({ kind: "all", review });
                }}
              >
                Review {review.matches.length}
              </Button>
            ) : data.teams.length > 0 ? (
              <Button
                variant="primary"
                disabled={filtering}
                onClick={() => setAdding(true)}
              >
                {PLAYER_ADD}
              </Button>
            ) : undefined
          }
        >
          {review && data.teams.length > 0 && (
            <RowMenuItem disabled={filtering} onClick={() => setAdding(true)}>
              {PLAYER_ADD}
            </RowMenuItem>
          )}
          <RowMenuItem disabled={filtering} onClick={() => setImporting(true)}>
            Import positions
          </RowMenuItem>
        </PageActions>
      </RosterHeading>
      <span className="sr-only" aria-live="polite">
        {!filtering && counted(shown.length, "player")}
      </span>
      <FilterBar
        tour="players-filters"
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
          ...(data.teams.length > 1 ||
          team ||
          data.players.some(
            (row) => !row.teams.length && !row.leagueTeams.length,
          )
            ? [
                {
                  label: "Team",
                  value: team,
                  onChange: (value: string) => apply(value, status, search),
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
                      <span>{value === "none" ? "No team" : "All teams"}</span>
                    );
                  },
                },
              ]
            : []),
          {
            label: "Status",
            value: status,
            onChange: (value) => apply(team, value, search),
            empty: "All",
            options: STATUS_OPTIONS.filter(
              (option) =>
                data.league.roster || !FROM_ROSTER.includes(option.value),
            ),
          },
        ]}
      />
      <div className="players roster-list">
        {filtering ? (
          <Pending />
        ) : visible.length === 0 ? (
          <Empty
            action={
              filtered ? (
                <Button
                  onClick={() => {
                    setSearch("");
                    apply("", "", "");
                    setSelected(new Set());
                    setPage(1);
                  }}
                >
                  Clear filters
                </Button>
              ) : data.teams.length === 0 ? (
                <Link
                  className="button"
                  to="/teams"
                  search={scopedSearch(route, guild)}
                >
                  Teams
                </Link>
              ) : undefined
            }
          >
            {filtered ? "No matching players." : "No players."}
          </Empty>
        ) : (
          <>
            <div className="selection-bar" data-tour="office-player-selection">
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
                          : new Set(pickable.map(selectionKey)),
                      )
                    }
                  />
                </span>
                <strong ref={count} role="status">
                  {chosen.length > 0
                    ? `${chosen.length} selected`
                    : shown.length > visible.length
                      ? `Select ${pickable.length} shown`
                      : "Select all"}
                </strong>
              </label>
              {chosen.length > 0 && (
                <RowMenu label="Selected players" disabled={write.isPending}>
                  {canMatch && (
                    <RowMenuItem
                      disabled={chosen.every(conflict)}
                      onClick={() => chooseBatch("player-link")}
                    >
                      Confirm
                    </RowMenuItem>
                  )}
                  {canMatch && (
                    <RowMenuItem onClick={() => chooseBatch("player-dismiss")}>
                      Dismiss
                    </RowMenuItem>
                  )}
                  <RowMenuItem onClick={() => chooseBatch("player-ignore")}>
                    {status === "ignored" ? "Unignore" : "Ignore"}
                  </RowMenuItem>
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
                  checked={selected.has(selectionKey(row))}
                  onToggle={() => toggle(selectionKey(row))}
                  onOpen={() => {
                    write.reset();
                    detail.open(playerRef(row), { q: search || undefined });
                  }}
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
      </div>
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
      {batch && (
        <ReviewBatch
          batch={batch}
          latest={review}
          selected={chosen}
          teams={teams}
          restoring={status === "ignored"}
          busy={write.isPending}
          error={write.error}
          close={closeBatch}
          submit={(payload) =>
            run(payload, () => {
              setSelected(new Set());
              closeBatch();
            })
          }
        />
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
          key={selectionKey(openRow)}
          row={openRow}
          data={data}
          error={write.error}
          reset={write.reset}
          teams={teams}
          busy={write.isPending}
          run={run}
          onClose={detail.close}
        />
      )}
    </>
  );
}

function ReviewBatch({
  batch,
  latest,
  selected,
  teams,
  restoring,
  busy,
  error,
  close,
  submit,
}: {
  batch: Batch;
  latest?: MatchReview;
  selected: PlayerRow[];
  teams: Map<string, TeamRef>;
  restoring: boolean;
  busy: boolean;
  error: Error | null;
  close: () => void;
  submit: (payload: object) => void;
}) {
  const global = batch.kind === "all";
  const ignore = batch.kind === "player-ignore";
  const rows = global ? [] : batch.rows;
  const label = global
    ? "Accept"
    : ignore && restoring
      ? "Unignore"
      : BATCH_ACTION[batch.kind];
  const blocked = batch.kind === "player-link" ? rows.filter(conflict) : [];
  const eligible = rows.filter((row) => !blocked.includes(row));
  const stale =
    (error instanceof ApiError && error.field === "matches") ||
    (global
      ? batch.review.revision !== latest?.revision
      : rows.some(
          (row) =>
            !selected.some(
              (entry) => selectionKey(entry) === selectionKey(row),
            ),
        ));
  const limit = !global && !ignore && eligible.length > 200;
  const payload = global
    ? {
        action: "player-confirm-strong",
        expectedMatches: batch.review.revision,
      }
    : ignore
      ? {
          action: batch.kind,
          subjects: rows.map((row) => `person:${row.personId}`),
          clear: restoring,
        }
      : {
          action: batch.kind,
          items: eligible.map((row) => ({
            personId: row.personId,
            expectedSuggestions: suggestionRefs(row),
          })),
        };
  return (
    <ConfirmDialog
      title={
        global
          ? `${acceptMatches(batch.review.matches.length)}?`
          : `${label} ${counted(eligible.length, "player")}?`
      }
      confirm={label}
      tone={ignore && !restoring ? "danger" : "primary"}
      busy={busy}
      disabled={stale || limit || (!global && eligible.length === 0)}
      error={stale ? null : error}
      onClose={close}
      onConfirm={() => submit(payload)}
    >
      {stale ? (
        <Notice tone="error">These matches changed. Review them again.</Notice>
      ) : null}
      {limit && <Notice tone="error">Choose up to 200 players.</Notice>}
      {global ? (
        <>
          <strong>All teams</strong>
          <RowList label="Matches" cells={{ lead: true }}>
            {batch.review.matches.map((match) => (
              <ListRow
                key={match.personId}
                name={match.name}
                lead={<JerseyDisc number={match.number} size={32} />}
                meta={
                  <span className="match-details">
                    {match.teamName && <span>{match.teamName}</span>}
                    <span>
                      {chipText({
                        name: match.targetName,
                        number: match.targetNumber,
                        leagueTeam: match.leagueTeam,
                      })}
                    </span>
                    <span>
                      {[reasons(match.evidence), match.claim ? "Claimed" : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                }
              />
            ))}
          </RowList>
        </>
      ) : (
        <>
          {blocked.length > 0 && (
            <Notice tone="warning">
              {counted(blocked.length, "conflict")} excluded.
            </Notice>
          )}
          <RowList label="Selected players" cells={{ lead: true, badge: true }}>
            {rows.map((row) => (
              <ListRow
                key={row.key}
                name={playerName(row)}
                lead={<JerseyDisc number={row.number} size={32} />}
                meta={
                  ignore ? (
                    row.teams
                      .map((id) => teams.get(id)?.name)
                      .filter(Boolean)
                      .join(", ")
                  ) : (
                    <span className="match-details">
                      {row.suggestions.map((s) => (
                        <span key={s.ref}>
                          {chipText(s)} · {reasons(s.evidence)}
                        </span>
                      ))}
                    </span>
                  )
                }
                badge={
                  blocked.includes(row) ? (
                    <StatusBadge status="conflict" />
                  ) : null
                }
              />
            ))}
          </RowList>
        </>
      )}
    </ConfirmDialog>
  );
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
      className="player-line"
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
  const includesTeam = row.links.length
    ? row.links.some((link) => link.leagueTeam === teamText)
    : suggestion?.leagueTeam === teamText;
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
        includesTeam ? "" : teamText,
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

const leagueKey = (target: string) => target.split(":").slice(0, 2).join(":");

function LeagueLink({ url }: { url: string | null }) {
  return url ? (
    <a
      className="button button--secondary"
      href={url}
      target="_blank"
      rel="noreferrer"
    >
      League profile
    </a>
  ) : null;
}

type Intent =
  | { kind: "move"; suggestion: Suggestion }
  | { kind: "unlink"; player: LeaguePlayer }
  | { kind: "remove"; team: Pick<TeamRef, "id" | "name"> }
  | { kind: "undo" | "add" }
  | { kind: "merge" | "link"; account: Account };

function PlayerSheet({
  row,
  data,
  teams,
  busy,
  error,
  reset,
  run,
  onClose,
}: {
  row: PlayerRow;
  data: View;
  teams: Map<string, TeamRef>;
  busy: boolean;
  error: Error | null;
  reset: () => void;
  run: (payload: object, done?: () => void) => void;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const [intent, setIntent] = useState<Intent>();
  const ask = (next?: Intent) => {
    reset();
    setIntent(next);
  };
  const close = () => ask();
  const stale = error instanceof ApiError && error.field === "matches";
  const confirmProps = { busy, error, disabled: stale, onClose: close };
  const name = playerName(row);
  const { personId, discord } = row;
  const leagueOnly = !personId;
  const target = row.links[0]?.ref;
  const membership = [...new Set([...row.teams, ...row.leagueTeams])]
    .map((id) => teams.get(id)?.name)
    .filter(Boolean)
    .join(", ");
  const accounts = data.accounts.filter((a) => a.personId !== personId);
  const otherPlayer = (other: { personId: string; name: string }) => {
    const player =
      data.players.find((item) => item.personId === other.personId) ??
      accounts.find((item) => item.personId === other.personId);
    return [
      other.name,
      player?.number && `#${player.number}`,
      player?.team && `· ${player.team}`,
    ]
      .filter(Boolean)
      .join(" ");
  };
  const linkAccount = (discordId: string) => {
    const account = accounts.find((a) => a.discordId === discordId);
    if (account) ask({ kind: personId ? "merge" : "link", account });
  };
  const linking = intent?.kind === "link" ? intent.account : undefined;
  const candidateIds = row.candidates.map((item) => item.personId);
  const add = () =>
    run(
      {
        action: "player-add",
        targetRef: target,
        expectedCandidates: candidateIds,
      },
      onClose,
    );
  const passOver = row.candidates
    .filter((item) => item.personId !== linking?.personId)
    .map(otherPlayer);
  const replacing =
    linking && target ? linking.leagueLinks[leagueKey(target)] : undefined;
  const previous =
    linking && target ? linking.leagueLinkRefs?.[leagueKey(target)] : undefined;
  const previousLink = (s: Suggestion) =>
    row.links.find(
      (link) => leagueKey(link.ref) === leagueKey(s.ref) && link.ref !== s.ref,
    );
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
  const item = (s: Suggestion) => ({
    personId,
    targetRef: s.ref,
    expectedSuggestions: suggestionRefs(row),
  });
  const link = (s: Suggestion, move: boolean) =>
    run(
      {
        action: "player-link",
        items: [item(s)],
        expectedCandidates: [
          personId,
          ...s.others.map((item) => item.personId),
        ],
        ...(move ? { move: true } : {}),
        expectedLink: {
          holderId: s.holder?.personId ?? null,
          previous: previousLink(s)?.ref ?? null,
          accountId: discord?.id ?? null,
        },
      },
      onClose,
    );
  const decide = (s: Suggestion) => {
    const moving = s.holder || previousLink(s);
    return (
      <>
        <Button
          disabled={busy}
          onClick={() =>
            run({ action: "player-dismiss", items: [item(s)] }, onClose)
          }
        >
          {s.claim ? "Decline" : "Dismiss"}
        </Button>
        <Button
          variant={row.suggestions.length === 1 ? "primary" : "secondary"}
          disabled={busy}
          onClick={() =>
            moving || s.others.length
              ? ask({ kind: "move", suggestion: s })
              : link(s, false)
          }
        >
          {moving ? "Move link" : "Confirm"}
        </Button>
      </>
    );
  };
  const single = row.suggestions.length === 1 ? row.suggestions[0] : undefined;
  const flag = (keep: boolean) =>
    run(
      {
        action: "player-ignore",
        subjects: [personId ? `person:${personId}` : `league:${target}`],
        ...(keep ? { flag: "non-league" } : {}),
        clear: keep ? row.keep : row.status === "ignored",
      },
      onClose,
    );
  const moving = intent?.kind === "move" ? intent.suggestion : undefined;
  const replaces = moving && !!(moving.holder || previousLink(moving));
  return (
    <PageSheet
      title={name}
      onClose={onClose}
      busy={busy}
      titleContent={
        <div className="team-person">
          {row.number && <JerseyDisc number={row.number} size={40} />}
          <div>
            <h2>{name}</h2>
            {membership && <span>{membership}</span>}
          </div>
        </div>
      }
      footer={
        single ? (
          decide(single)
        ) : leagueOnly && target ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              row.candidates.length ? ask({ kind: "add" }) : add()
            }
          >
            Add as player
          </Button>
        ) : undefined
      }
    >
      <PlayerBadges row={row} />
      {!intent && error && <Notice tone="error">{error.message}</Notice>}
      {row.suggestions.length > 0 && (
        <section className="player-facts" data-tour="office-match-evidence">
          <h3>
            {row.suggestions.length === 1
              ? "Suggested link"
              : "Suggested links"}
          </h3>
          {row.suggestions.map((s) => (
            <div className="player-match" key={s.ref}>
              <div className="team-person">
                <TeamCrest
                  team={s.teamId ? teams.get(s.teamId) : undefined}
                  displayName={s.leagueTeam}
                />
                <div>
                  <strong>{leagueIdentity(row, s) || chipText(s)}</strong>
                  <span>
                    {[reasons(s.evidence), s.claim ? "Claimed" : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              </div>
              {(s.holder || s.others.length > 0 || previousLink(s)) && (
                <dl className="roster-facts">
                  {s.holder && (
                    <div>
                      <dt>Linked to</dt>
                      <dd>{otherPlayer(s.holder)}</dd>
                    </div>
                  )}
                  {s.others.length > 0 && (
                    <div>
                      <dt>Also suggested</dt>
                      <dd>{s.others.map(otherPlayer).join(", ")}</dd>
                    </div>
                  )}
                  {previousLink(s) && (
                    <div>
                      <dt>Replaces</dt>
                      <dd>{previousLink(s)?.name}</dd>
                    </div>
                  )}
                </dl>
              )}
              {s.url && (
                <div className="actions">
                  <LeagueLink url={s.url} />
                </div>
              )}
              {!single && <div className="actions">{decide(s)}</div>}
            </div>
          ))}
        </section>
      )}
      {(row.positions ||
        discord ||
        row.links.length > 0 ||
        row.candidates.length > 0) && (
        <section className="player-facts">
          <h3>Membership</h3>
          <dl className="roster-facts">
            {row.positions && (
              <div>
                <dt>Position</dt>
                <dd>{row.positions}</dd>
              </div>
            )}
            {discord?.name && discord.name !== name && (
              <div>
                <dt>Discord</dt>
                <dd>{discord.name}</dd>
              </div>
            )}
            {row.links.map((player) => (
              <div key={player.ref}>
                <dt>League</dt>
                <dd>{leagueIdentity(row, player) || chipText(player)}</dd>
              </div>
            ))}
            {row.candidates.length > 0 && (
              <div>
                <dt>Possible matches</dt>
                <dd>{row.candidates.map((item) => item.name).join(", ")}</dd>
              </div>
            )}
          </dl>
          {discord && (
            <div className="actions">
              <Link
                className="button button--secondary"
                to="/profile"
                search={scopedSearch(search, guild, { id: discord.id })}
              >
                View profile
              </Link>
              <a
                className="button button--secondary"
                href={`https://discord.com/users/${discord.id}`}
                target="_blank"
                rel="noreferrer"
              >
                {OPEN_IN_DISCORD}
              </a>
            </div>
          )}
          {row.links.map((player) => (
            <div key={player.ref} className="actions">
              {row.links.length > 1 && <strong>{chipText(player)}</strong>}
              <LeagueLink url={player.url} />
              {personId && (
                <Button
                  variant="quiet"
                  className="is-danger"
                  disabled={busy}
                  onClick={() => ask({ kind: "unlink", player })}
                >
                  {UNLINK_LEAGUE}
                </Button>
              )}
            </div>
          ))}
        </section>
      )}
      {!discord && accounts.length > 0 && (
        <SelectField
          label="Link account"
          options={accounts.map((a) => ({
            value: a.discordId,
            label: a.number
              ? `${a.name || "Discord account"} #${a.number}`
              : a.name || "Discord account",
          }))}
          value=""
          empty="Choose an account"
          disabled={busy}
          onValueChange={linkAccount}
        />
      )}
      {row.merge && (
        <div className="player-removal">
          <strong>{row.merge.name || "Discord account"}</strong>
          <Button
            variant="quiet"
            className="is-danger"
            disabled={busy}
            onClick={() => ask({ kind: "undo" })}
          >
            {UNDO_MERGE}
          </Button>
        </div>
      )}
      {events.length > 0 && (
        <section className="player-facts roster-list">
          <h3>History</h3>
          <RowList label="History" cells={{}}>
            {events.map((event) => (
              <ListRow
                key={event.key}
                name={event.label}
                meta={when(event.at / 1000, data.timeZone)}
              />
            ))}
          </RowList>
        </section>
      )}
      {row.removable.map((team) => (
        <div className="player-removal" key={team.id}>
          <strong>{team.name}</strong>
          <Button
            variant="quiet"
            className="is-danger"
            disabled={busy}
            onClick={() => ask({ kind: "remove", team })}
          >
            {PLAYER_REMOVE}
          </Button>
        </div>
      ))}
      {(personId || target) && (
        <div className="player-flags actions">
          {personId && (row.status === "not-on-league" || row.keep) && (
            <Button disabled={busy} onClick={() => flag(true)}>
              {row.keep ? "Stop keeping" : "Keep"}
            </Button>
          )}
          <Button variant="quiet" disabled={busy} onClick={() => flag(false)}>
            {row.status === "ignored" ? "Unignore" : "Ignore"}
          </Button>
        </div>
      )}
      {intent?.kind === "add" && (
        <ConfirmDialog
          {...confirmProps}
          title={`Add ${name} as a separate player?`}
          confirm="Add as player"
          tone="danger"
          onConfirm={add}
        >
          <p>Passes over {passOver.join(", ")}.</p>
        </ConfirmDialog>
      )}
      {intent?.kind === "unlink" && (
        <ConfirmDialog
          {...confirmProps}
          title={`${UNLINK_LEAGUE} ${name} from the league?`}
          confirm={UNLINK_LEAGUE}
          tone="danger"
          onConfirm={() =>
            run(
              {
                action: "player-unlink",
                personId,
                targetRef: intent.player.ref,
              },
              onClose,
            )
          }
        >
          <p>{chipText(intent.player)}</p>
        </ConfirmDialog>
      )}
      {intent?.kind === "merge" && personId && (
        <MergeModal
          account={intent.account}
          row={row}
          busy={busy}
          onClose={close}
          error={error}
          onMerge={(fields) =>
            run(
              {
                action: "player-merge",
                personId,
                discordId: intent.account.discordId,
                fields,
              },
              onClose,
            )
          }
        />
      )}
      {linking && target && (
        <ConfirmDialog
          {...confirmProps}
          title={linkAccountTitle(linking.name || "the account", name)}
          confirm="Link"
          onConfirm={() =>
            run(
              {
                action: "player-link",
                items: [{ personId: linking.personId, targetRef: target }],
                expectedCandidates: candidateIds,
                ...(replacing ? { move: true } : {}),
                expectedLink: {
                  holderId: null,
                  previous: previous ?? null,
                  accountId: linking.discordId,
                },
              },
              onClose,
            )
          }
        >
          {replacing && <p>{linkAccountReplaces(replacing)}</p>}
          {passOver.length > 0 && <p>Passes over {passOver.join(", ")}.</p>}
        </ConfirmDialog>
      )}
      {intent?.kind === "remove" && personId && (
        <ConfirmDialog
          {...confirmProps}
          title={removePlayerTitle(name)}
          confirm={PLAYER_REMOVE}
          tone="danger"
          onConfirm={() =>
            run(
              { action: "player-remove", personId, teamId: intent.team.id },
              onClose,
            )
          }
        >
          <strong>{intent.team.name}</strong>
          <p>{REMOVE_PLAYER_NOTE}</p>
        </ConfirmDialog>
      )}
      {intent?.kind === "undo" && row.merge && (
        <ConfirmDialog
          {...confirmProps}
          title={undoMergeTitle(row.merge.name || "the account")}
          confirm={UNDO_MERGE}
          tone="danger"
          onConfirm={() =>
            run(
              {
                action: "player-account-unlink",
                discordId: row.merge?.discordId,
              },
              onClose,
            )
          }
        >
          <strong>
            {name}
            {row.number ? ` #${row.number}` : ""}
          </strong>
          <p>{undoMergeBody(row.merge.name || "The account")}</p>
        </ConfirmDialog>
      )}
      {moving && (
        <ConfirmDialog
          {...confirmProps}
          title={`${replaces ? "Move" : "Link"} ${chipText(moving)}?`}
          confirm={replaces ? "Move link" : "Confirm"}
          cancel={replaces ? "Keep current" : "Cancel"}
          tone="danger"
          onConfirm={() => link(moving, !!replaces)}
        >
          <dl className="roster-facts">
            {moving.holder && (
              <div>
                <dt>From</dt>
                <dd>{otherPlayer(moving.holder)}</dd>
              </div>
            )}
            <div>
              <dt>To</dt>
              <dd>
                {name}
                {row.number ? ` #${row.number}` : ""}
              </dd>
            </div>
            {moving.others.length > 0 && (
              <div>
                <dt>Passes over</dt>
                <dd>{moving.others.map(otherPlayer).join(", ")}</dd>
              </div>
            )}
            {previousLink(moving) && (
              <div>
                <dt>Replaces</dt>
                <dd>{previousLink(moving)?.name}</dd>
              </div>
            )}
          </dl>
        </ConfirmDialog>
      )}
    </PageSheet>
  );
}

/** Merge profiles (design 6.5): one choice per field that differs, the account holder's value first. */
function MergeModal({
  account,
  row,
  error,
  busy,
  onClose,
  onMerge,
}: {
  account: Account;
  row: PlayerRow;
  error: Error | null;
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
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="merge-profiles"
            variant="primary"
            disabled={busy}
          >
            Merge
          </Button>
        </>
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
        {error && <Notice tone="error">{error.message}</Notice>}
        <dl className="roster-facts">
          <div>
            <dt>Discord account</dt>
            <dd>{account.name}</dd>
          </div>
          <div>
            <dt>Player record</dt>
            <dd>{playerName(row)}</dd>
          </div>
        </dl>
        {differ.map(({ field, label }) => (
          <fieldset className="join-options" key={field}>
            <legend>{label}</legend>
            {(["account", "player"] as const).map((side) => (
              <label key={side}>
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

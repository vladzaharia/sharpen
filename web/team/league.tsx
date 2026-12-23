import { Temporal } from "@js-temporal/polyfill";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { ArrowRight, RefreshCw, Upload } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  KEEP_OURS,
  LEAGUE_NO_TEAM_LINKED,
  LEAGUE_UPDATE_ALL,
  LEAGUE_UPDATE_NOW,
  LEAGUE_UPDATED,
  LINK_A_TEAM,
  RINK_SCHEDULE,
  USE_LEAGUE,
  USE_RINK_SCHEDULE,
} from "../../src/copy";
import { gameDateTime } from "../../src/core/game-clock";
import type { LeagueView } from "../../src/team/league/page";
import { DEFAULT_TIMEZONE } from "../../src/zones";
import { PageSheet } from "../apps/page-actions";
import { Crest, DayBlock } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { ListRow, PageActions, RowList } from "../list";
import { useRosterDenial } from "../office-roster";
import { RowMenu, RowMenuItem } from "../row-menu";
import {
  type ServerClock,
  sessionZone,
  useSessionClock,
  withServerClock,
} from "../session-clock";
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  InFlight,
  Modal,
  Notice,
  PageHeading,
  Panel,
  Pending,
  SelectField,
  StatusBadge,
  toast,
} from "../ui";
import { useMutationPost } from "../use-write";
import { scopedSearch, useTeamOverview, useWorkspace } from "../workspace";
import { clock, dayLabel, plural, stamp } from "./format";
import { useScheduleWrite } from "./schedule";
import { LeagueStyles, SeasonLists } from "./season-list";
import { Segmented } from "./segmented";

export type LeagueData = LeagueView & {
  timeZone: string;
  csrf: string;
  guildId: string;
};
type View = LeagueData;
type Team = View["teams"][number];
export type Held = View["held"][number];

const leagueKey = (guild: string) => [...workspaceKey(guild), "team-league"];
export const fetchLeague = (guild: string) => ({
  queryKey: leagueKey(guild),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<View>("/api/team/league", { guild, signal }).then(withServerClock),
  retry: (count: number, error: Error) =>
    !(error instanceof ApiError && error.status < 500) && count < 2,
});

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Couldn’t do that. Try again.";

function LeaveLeague({ guild }: { guild: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({
      to: "/teams",
      search: scopedSearch({}, guild),
      replace: true,
    });
  }, [guild, navigate]);
  return null;
}

export function LeaguePage() {
  const { guild, manager } = useWorkspace();
  const overview = useTeamOverview(guild);
  // No team's source offers a league page: the team pages hold what is left, such as an upload.
  const offered = overview.data?.league;
  const query = useQuery({
    ...fetchLeague(guild),
    enabled: manager && offered === true,
  });
  if (!manager) return <LeaveLeague guild={guild} />;
  if (offered === false) return <LeaveLeague guild={guild} />;
  if (overview.isError)
    return (
      <QueryFailure
        error={overview.error}
        retry={() => void overview.refetch()}
      />
    );
  if (query.isError)
    return (
      <QueryFailure error={query.error} retry={() => void query.refetch()} />
    );
  if (overview.isPending || query.isPending)
    return (
      <>
        <PageHeading title="League" />
        <Pending />
      </>
    );
  return (
    <QueryContent query={overview}>
      {() => (
        <QueryContent headed query={query}>
          {(data) =>
            data.guildId === guild ? (
              <League key={guild} data={data} />
            ) : (
              <QueryFailure
                error={new Error("Server changed.")}
                retry={() => void query.refetch()}
              />
            )
          }
        </QueryContent>
      )}
    </QueryContent>
  );
}

function League({ data }: { data: View & { serverClock: ServerClock } }) {
  const { guild, administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const write = useScheduleWrite(guild, data.csrf, "team-league");
  const denied = useRosterDenial(guild, "team-league");
  const [uploading, setUploading] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const sending = useRef(false);
  const now = useSessionClock(
    data.teams.flatMap((team) =>
      team.syncOpensAt === null ? [] : [{ startsAt: team.syncOpensAt }],
    ),
    data.timeZone,
    data.serverClock,
  );
  const cooling = (team: Team) =>
    team.syncOpensAt !== null && team.syncOpensAt > now;
  const syncTeams = data.features.sync
    ? data.teams.filter((team) => team.canSync)
    : [];
  const canUpload = data.uploadTeams.length > 0;
  const canUpdate = syncTeams.length > 0;
  const checking = syncing || write.isPending;
  const recovery =
    administrator &&
    data.connection.admin &&
    Boolean(data.deletedSeasons?.length);
  const tab =
    search.part === "review" ||
    search.part === "seasons" ||
    search.part === "teams"
      ? search.part
      : !data.teams.length && recovery
        ? "seasons"
        : "teams";
  const count = data.heldTotal ?? data.held.length;
  const ready = syncTeams.filter((team) => !data.paused && !cooling(team));
  const available = useRef(new Set<string>());
  useLayoutEffect(() => {
    available.current = new Set(ready.map((team) => team.id));
    return () => available.current.clear();
  }, [ready]);

  const syncOne = (team: Team) => {
    if (!available.current.has(team.id) || sending.current || write.isPending)
      return;
    write.mutate(
      { action: "sync-now", teamId: team.id },
      {
        onSuccess: () =>
          toast(`Checking the league for ${team.name}.`, "neutral"),
        onError: (error) => toast(message(error), "error"),
      },
    );
  };

  // Each team has its own cooldown. Stop on an access refusal, or if the
  // manager changes clubs while this list of requests is in progress.
  const syncAll = async () => {
    if (sending.current || write.isPending || !ready.length) return;
    sending.current = true;
    setSyncing(true);
    let started = 0;
    let refusal = "";
    try {
      for (const team of ready) {
        if (!available.current.has(team.id)) continue;
        try {
          await write.mutateAsync({ action: "sync-now", teamId: team.id });
          started++;
        } catch (error) {
          if (denied(error)) return;
          refusal ||= `${team.name} · ${message(error)}`;
        }
      }
      if (started)
        toast(`Checking the league for ${plural(started, "team")}.`, "neutral");
      if (refusal) toast(refusal, "error");
    } finally {
      sending.current = false;
      setSyncing(false);
    }
  };
  const settings = (
    <Link
      to="/settings/$section"
      params={{ section: "teams" }}
      search={scopedSearch(search, guild, { part: "league" })}
    />
  );
  return (
    <div className="office-league">
      <LeagueStyles />
      <PageHeading title="League">
        <PageActions
          primary={
            tab !== "teams" ? undefined : canUpdate ? (
              <Button
                variant="primary"
                data-tour="league-update"
                aria-busy={checking || undefined}
                disabled={checking || ready.length === 0}
                onClick={() => void syncAll()}
              >
                {checking ? (
                  <InFlight>
                    <span className="sr-only">Updating</span>
                  </InFlight>
                ) : (
                  <RefreshCw size={16} aria-hidden />
                )}
                {LEAGUE_UPDATE_ALL}
              </Button>
            ) : canUpload ? (
              <Button variant="primary" onClick={() => setUploading("")}>
                <Upload size={16} aria-hidden /> Upload
              </Button>
            ) : undefined
          }
        >
          {canUpload && (canUpdate || tab !== "teams") && (
            <RowMenuItem disabled={checking} onClick={() => setUploading("")}>
              Upload
            </RowMenuItem>
          )}
          <RowMenuItem render={settings}>League and rinks</RowMenuItem>
          <RowMenuItem
            render={
              <Link to="/sync-history" search={scopedSearch(search, guild)} />
            }
          >
            Sync history
          </RowMenuItem>
        </PageActions>
      </PageHeading>
      <div className="league-desk stack">
        <div className="league-tabs">
          <Segmented label="League" hideLabel fill>
            {(["teams", "review", "seasons"] as const).map((id) => {
              const label = {
                teams: "Teams",
                review: "Review",
                seasons: "Seasons",
              }[id];
              return (
                <Button
                  key={id}
                  aria-label={label}
                  aria-pressed={id === tab}
                  aria-description={
                    id === "review" ? plural(count, "change") : undefined
                  }
                  onClick={() =>
                    void navigate({
                      to: "/league",
                      search: scopedSearch(search, guild, {
                        part: id === "teams" && !recovery ? undefined : id,
                      }),
                    })
                  }
                >
                  {label}
                  {id === "review" && count > 0 && (
                    <span className="league-total">
                      {count.toLocaleString("en-US")}
                    </span>
                  )}
                </Button>
              );
            })}
          </Segmented>
        </div>
        {tab === "review" ? (
          <LeagueReview data={data} />
        ) : tab === "seasons" ? (
          <SeasonLists key={String(administrator)} data={data} />
        ) : (
          <>
            {data.notices.map((notice) => (
              <Notice key={notice.text} tone={notice.tone}>
                {notice.text}
              </Notice>
            ))}
            {data.teams.length ? (
              <Panel className="league-teams">
                <RowList
                  label="Teams"
                  cells={{ lead: true, badge: true, last: true }}
                >
                  {data.teams.map((team) => {
                    const sync = syncTeams.includes(team);
                    const upload = data.uploadTeams.some(
                      (item) => item.id === team.id,
                    );
                    const next =
                      cooling(team) && team.syncOpensAt !== null
                        ? `Next update ${clock(team.syncOpensAt, data.timeZone)}`
                        : team.lastSync
                          ? `${LEAGUE_UPDATED} ${stamp(team.lastSync, data.timeZone)}`
                          : "";
                    const summary = [
                      team.leagueTeam === team.name ? null : team.leagueTeam,
                      team.season,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <ListRow
                        key={team.id}
                        className="list-row--wrap"
                        lead={
                          <Crest
                            team={{
                              name: team.name,
                              logoUrl: team.logo_emoji_id
                                ? `/team-logos/${team.logo_emoji_id}.png`
                                : null,
                            }}
                            size={32}
                            decorative
                          />
                        }
                        name={team.name}
                        open={
                          <Link
                            to="/teams/$teamId"
                            params={{ teamId: team.id }}
                            search={scopedSearch(search, guild)}
                          />
                        }
                        meta={
                          (summary || next) && (
                            <>
                              {summary && <span>{summary}</span>}
                              {next && (
                                <span className="league-update-time">
                                  {next}
                                </span>
                              )}
                            </>
                          )
                        }
                        badge={<Problem team={team} data={data} />}
                        menu={
                          sync || upload ? (
                            <RowMenu label={`Actions for ${team.name}`}>
                              {sync && (
                                <RowMenuItem
                                  disabled={checking || !ready.includes(team)}
                                  onClick={() => syncOne(team)}
                                >
                                  {LEAGUE_UPDATE_NOW}
                                </RowMenuItem>
                              )}
                              {upload && (
                                <RowMenuItem
                                  disabled={checking}
                                  onClick={() => setUploading(team.id)}
                                >
                                  Upload file
                                </RowMenuItem>
                              )}
                            </RowMenu>
                          ) : undefined
                        }
                      />
                    );
                  })}
                </RowList>
              </Panel>
            ) : (
              <Empty
                action={
                  <Link
                    className="button"
                    to="/settings/$section"
                    params={{ section: "teams" }}
                    search={scopedSearch(search, guild, { part: "league" })}
                  >
                    {LINK_A_TEAM}
                  </Link>
                }
              >
                {LEAGUE_NO_TEAM_LINKED(data.features.sources[0]?.name ?? "")}
              </Empty>
            )}
            {data.newSeason && (
              <div className="league-setup">
                <strong>{data.newSeason.name}</strong>
                <Link
                  className="button"
                  to="/league/seasons/$seasonId"
                  params={{ seasonId: data.newSeason.id }}
                  search={scopedSearch(search, guild, {
                    season: data.newSeason.key,
                  })}
                >
                  Set up season
                </Link>
              </div>
            )}
          </>
        )}
      </div>
      {canUpload && uploading !== null && (
        <UploadFile
          csrf={data.csrf}
          teams={data.uploadTeams}
          initialTeam={uploading}
          guild={guild}
          onClose={() => setUploading(null)}
        />
      )}
    </div>
  );
}

function Problem({ team, data }: { team: Team; data: View }) {
  if (!team.problem) return null;
  if (team.problem.kind === "failed")
    return <StatusBadge status="update-failed" />;
  if (team.problem.kind === "retrying")
    return (
      <StatusBadge status="retrying">
        Retrying {clock(team.problem.at, data.timeZone)}
      </StatusBadge>
    );
  return <StatusBadge status="stale" />;
}

const FIELD_NOTE: Record<string, string> = {
  time: "Time",
  rink: "Rink",
  locker_room: "Locker room",
  opponent: "Opponent",
  status: "Status",
};
const STATUS_WORDS: Record<string, string> = {
  scheduled: "Scheduled",
  postponed: "Postponed",
  cancelled: "Cancelled",
  final: "Final",
  forfeit: "Forfeit",
};
const RESULT_WORDS: Record<string, string> = {
  W: "Won",
  L: "Lost",
  T: "Tied",
  OTL: "Lost in overtime",
  SOL: "Lost in shootout",
};

/** "2026-12-12 20:30" in the league's zone, as seconds. */
const wallSeconds = (value: unknown, zone: string | null) => {
  const [date = "", time = ""] = String(value).split(" ");
  try {
    return (
      Temporal.ZonedDateTime.from(
        `${date}T${time}[${zone ?? DEFAULT_TIMEZONE}]`,
        { disambiguation: "reject", overflow: "reject" },
      ).epochMilliseconds / 1000
    );
  } catch {
    return null;
  }
};

/** Times on one day show the clock; a move to another day shows the day too. */
function heldTimes(row: Held, timeZone: string) {
  const one = row.leagueAt ?? wallSeconds(row.league, row.sourceZone);
  const two = row.startsAt ?? wallSeconds(row.yours, row.sourceZone);
  const sameDay =
    one !== null &&
    two !== null &&
    gameDateTime(one, timeZone)
      .toPlainDate()
      .equals(gameDateTime(two, timeZone).toPlainDate());
  const show = (value: number | null) => {
    if (value === null) return "Not set";
    const label = (sameDay ? clock : stamp)(value, timeZone);
    return one !== null &&
      two !== null &&
      sessionZone(one, timeZone) !== sessionZone(two, timeZone)
      ? `${label} ${sessionZone(value, timeZone)}`
      : label;
  };
  return [show(two), show(one)] as [string, string];
}

type Score = {
  for: number | null;
  against: number | null;
  result: string | null;
};
const scoreText = (value: unknown) => {
  const one = value as Score | null;
  if (!one || typeof one.for !== "number" || typeof one.against !== "number")
    return "No score";
  const word = one.result ? RESULT_WORDS[one.result] : undefined;
  return `${word ? `${word} ` : ""}${one.for}–${one.against}`;
};

const plain = (value: unknown) =>
  typeof value === "string" && value ? value : "None";

const ACTIONS: Record<string, [string, string]> = {
  edited: [USE_LEAGUE, KEEP_OURS],
  result: [USE_LEAGUE, KEEP_OURS],
  missing: ["Cancel game", "Keep"],
  adopt: ["Merge", "Keep both"],
  roster_removed: ["Remove from team", "Keep"],
};

export function changeOf(row: Held, zone: string) {
  const game = [row.team, row.opponent].filter(Boolean).join(" vs ") || "Game";
  const name = row.kind === "roster_removed" ? row.player || "Player" : game;
  const source = row.source === "rink" ? RINK_SCHEDULE : "League";
  const gameTime =
    row.startsAt === null ? "Not set" : stamp(row.startsAt, zone);
  const when = row.startsAt === null ? "" : clock(row.startsAt, zone);
  const title =
    FIELD_NOTE[row.field] ??
    (
      {
        missing: "Missing game",
        adopt: "Duplicate game",
        roster_removed: "Roster change",
        result: "Result",
      } as Record<string, string>
    )[row.kind] ??
    "Change";
  const [apply, keep] =
    row.kind === "edited" && row.source === "rink"
      ? [USE_RINK_SCHEDULE, KEEP_OURS]
      : (ACTIONS[row.kind] ?? [USE_LEAGUE, KEEP_OURS]);
  const values = (): [string, string] => {
    if (row.kind === "missing") return [gameTime, "Not on schedule"];
    if (row.kind === "roster_removed")
      return [row.team || "On team", "Not on roster"];
    if (row.kind === "adopt") {
      const first = row.candidates[0];
      return [
        first && row.candidates.length === 1
          ? stamp(first.startsAt, zone)
          : first
            ? plural(row.candidates.length, "matching game")
            : "No match",
        gameTime,
      ];
    }
    if (row.kind === "result")
      return [scoreText(row.yours), scoreText(row.league)];
    if (row.field === "time") return heldTimes(row, zone);
    if (row.field === "status")
      return [
        STATUS_WORDS[String(row.yours)] ?? "Changed",
        STATUS_WORDS[String(row.league)] ?? "Changed",
      ];
    return [plain(row.yours), plain(row.league)];
  };
  const [current, proposed] = values();
  return {
    apply,
    keep,
    name,
    title,
    current,
    proposed,
    source,
    gameTime,
    when,
  };
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    reviewList?: boolean;
  }
}

function LeagueReview({ data }: { data: View }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const router = useRouter();
  const [wide, setWide] = useState<boolean>();
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const size = () =>
      setWide(
        getComputedStyle(node).getPropertyValue("--detail").trim() === "inline",
      );
    const observer = new ResizeObserver(size);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    size();
    return () => observer.disconnect();
  }, []);
  const found = data.held.find((row) => row.id === search.change);
  const selected = found ?? (wide ? data.held[0] : undefined);

  // A save and the refreshed list can both dismiss this change before
  // the browser finishes a single trip back to the review list.
  const closing = useRef<string | undefined>(undefined);
  const close = useCallback(() => {
    if (!search.change || closing.current === search.change) return;
    closing.current = search.change;
    if (router.history.location.state.reviewList) router.history.back();
    else
      void router.navigate({
        to: "/league",
        search: scopedSearch(search, guild, { part: "review" }),
        replace: true,
        resetScroll: false,
      });
  }, [guild, router, search]);
  useEffect(() => {
    if (!search.change) closing.current = undefined;
    else if (!found) close();
  }, [search.change, found, close]);

  if (!data.held.length) return <Empty>No changes to review.</Empty>;
  return (
    <div ref={measure} className="league-columns league-review">
      <Panel className="league-inbox">
        <RowList label="Changes to review" cells={{ lead: true, last: true }}>
          {data.held.map((row) => {
            const { name, title, current, proposed, when } = changeOf(
              row,
              data.timeZone,
            );
            const date = row.startsAt
              ? gameDateTime(row.startsAt, data.timeZone)
              : null;
            const detail = ["edited", "result"].includes(row.kind);
            return (
              <ListRow
                key={row.id}
                className={
                  row.id === selected?.id
                    ? "list-row--wrap list-row--next"
                    : "list-row--wrap"
                }
                name={name}
                lead={
                  date ? (
                    <DayBlock
                      weekday={date.toLocaleString("en-US", { month: "short" })}
                      date={date.day}
                    />
                  ) : row.team ? (
                    <Crest team={{ name: row.team }} size={32} decorative />
                  ) : undefined
                }
                meta={
                  <>
                    <span>
                      {[
                        title,
                        row.kind === "roster_removed"
                          ? row.team
                          : row.field === "time"
                            ? null
                            : when,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    {detail && (
                      <span className="league-diff">
                        {current}
                        <ArrowRight aria-hidden size={14} />
                        <span className="sr-only"> to </span>
                        <strong>{proposed}</strong>
                      </span>
                    )}
                  </>
                }
                open={
                  <Link
                    to="/league"
                    search={scopedSearch(search, guild, {
                      part: "review",
                      change: row.id,
                    })}
                    state={wide ? {} : { reviewList: true }}
                    aria-current={row.id === selected?.id ? "true" : undefined}
                    aria-haspopup={wide ? undefined : "dialog"}
                    aria-label={[
                      `Review ${name}`,
                      title,
                      row.startsAt && stamp(row.startsAt, data.timeZone),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    replace={Boolean(search.change)}
                    resetScroll={false}
                  />
                }
              />
            );
          })}
        </RowList>
      </Panel>
      {selected && wide !== undefined && (
        <Decision
          key={`${selected.id}-${selected.seenAt}`}
          row={selected}
          data={data}
          wide={wide}
          close={close}
        />
      )}
    </div>
  );
}

function Decision({
  row,
  data,
  wide,
  close,
}: {
  row: Held;
  data: View;
  wide: boolean;
  close: () => void;
}) {
  const { guild } = useWorkspace();
  const write = useScheduleWrite(guild, data.csrf, "team-league");
  const queryClient = useQueryClient();
  const stale =
    write.error instanceof ApiError &&
    write.error.status < 500 &&
    !write.error.field;
  const refresh = stale && (
    <Button
      onClick={() =>
        void queryClient
          .invalidateQueries({ queryKey: leagueKey(guild) })
          .then(() => write.reset())
      }
    >
      Refresh change
    </Button>
  );
  const [confirming, setConfirming] = useState(false);
  const [picked, setPicked] = useState("");
  const { apply, keep, title, name, source, current, proposed, gameTime } =
    changeOf(row, data.timeZone);
  const removal = row.kind === "roster_removed";
  const destructive = row.kind === "missing" || removal;
  const merge = row.kind === "adopt";
  const multiple = merge && row.candidates.length > 1;
  const target = multiple
    ? row.candidates.find((game) => game.id === picked)?.id
    : row.candidates[0]?.id;
  const decide = (decision: "apply" | "keep") => {
    if (stale || write.isPending || (decision === "apply" && merge && !target))
      return;
    write.mutate(
      {
        action: "league-decide",
        id: row.id,
        decision,
        target: decision === "apply" && merge ? target : undefined,
        seenAt: row.seenAt ?? undefined,
      },
      {
        onSuccess: () => {
          setConfirming(false);
          if (!wide) close();
          toast(decision === "keep" ? "Kept." : "Saved.");
        },
      },
    );
  };
  const controls = (
    <>
      <Button
        disabled={stale || write.isPending}
        onClick={() => decide("keep")}
      >
        {keep}
      </Button>
      <Button
        variant={destructive ? "danger" : "primary"}
        disabled={stale || write.isPending || (merge && !row.candidates.length)}
        onClick={() => {
          if (destructive || merge) {
            write.reset();
            setPicked("");
            setConfirming(true);
          } else decide("apply");
        }}
      >
        {apply}
      </Button>
    </>
  );
  const body = (
    <>
      <div className="league-change">
        <strong>{name}</strong>
        {row.startsAt && row.kind !== "missing" && !merge && (
          <span className="muted">
            {row.field === "time"
              ? dayLabel(row.startsAt, data.timeZone)
              : gameTime}
          </span>
        )}
      </div>
      <dl className="league-comparison">
        <div>
          <dt>Current</dt>
          <dd>{current}</dd>
        </div>
        <div>
          <dt>{source}</dt>
          <dd>{proposed}</dd>
        </div>
      </dl>
      {write.error && !confirming && (
        <>
          <Notice tone="error">{write.error.message}</Notice>
          {refresh}
        </>
      )}
      {confirming && (
        <ConfirmDialog
          title={
            removal
              ? `Remove ${name} from ${row.team || "the team"}?`
              : merge
                ? `Merge ${name}?`
                : `Cancel ${name}?`
          }
          tone={destructive ? "danger" : "primary"}
          confirm={apply}
          disabled={stale || (merge && !target)}
          busy={write.isPending}
          onClose={() => {
            write.reset();
            setConfirming(false);
          }}
          error={write.error}
          onConfirm={() => decide("apply")}
        >
          {refresh}
          {removal ? (
            <p>No longer on the league roster.</p>
          ) : merge ? (
            <p>League · {gameTime}</p>
          ) : (
            <p>{gameTime} · Not on the league schedule</p>
          )}
          {multiple ? (
            <SelectField
              label="Game to merge"
              value={picked}
              onValueChange={(value) => {
                write.reset();
                setPicked(value);
              }}
              empty="Choose a game"
              disabled={write.isPending}
              options={row.candidates.map((game) => ({
                value: game.id,
                label: [game.opponent, stamp(game.startsAt, data.timeZone)]
                  .filter(Boolean)
                  .join(" · "),
              }))}
            />
          ) : (
            merge &&
            row.candidates[0] && (
              <p>
                {[
                  row.candidates[0].opponent,
                  stamp(row.candidates[0].startsAt, data.timeZone),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )
          )}
        </ConfirmDialog>
      )}
    </>
  );
  return wide ? (
    <Panel className="league-decision" title={title}>
      {body}
      <div className="actions">{controls}</div>
    </Panel>
  ) : (
    <PageSheet
      title={title}
      className="league-decision-sheet"
      busy={write.isPending}
      onClose={close}
      footer={controls}
    >
      {body}
    </PageSheet>
  );
}

type UploadDone = {
  summary?: string;
  warnings?: string[];
  moves?: string[];
  pending?: { gameId: string; from: number; to: number }[];
};

// Duplicate lines are distinct skipped file rows.
function uploadLines(done: UploadDone) {
  const seen = new Map<string, number>();
  const moves = done.moves ?? [];
  return [...moves, ...(done.warnings ?? [])].map((line, index) => {
    const occurrence = (seen.get(line) ?? 0) + 1;
    seen.set(line, occurrence);
    return { line, id: `${line}:${occurrence}`, move: index < moves.length };
  });
}

export function UploadFile({
  csrf,
  teams,
  initialTeam,
  guild,
  onClose,
}: {
  csrf: string;
  teams: { id: string; name: string; schedule?: boolean; roster?: boolean }[];
  initialTeam: string;
  guild: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const denied = useRosterDenial(guild, "team-league");
  const upload = useMutationPost("/api/team/upload", guild, csrf);
  const sending = useRef(false);
  const [team, setTeam] = useState(initialTeam || (teams[0]?.id ?? ""));
  const selected = teams.find((item) => item.id === team);
  const [preferred, setKind] = useState("schedule");
  const kind =
    selected?.schedule === false
      ? "roster"
      : selected?.roster === false
        ? "schedule"
        : preferred;
  const preview = useRef<{ text: string; kind: string; team: string } | null>(
    null,
  );
  const [done, setDone] = useState<UploadDone | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<(Error & { field?: string }) | null>(null);
  const submit = async (
    chosen: File | null,
    confirmMoves?: UploadDone["pending"],
  ) => {
    if (sending.current) return;
    setError(null);
    if (!selected) {
      setError(new Error("Choose a team."));
      return;
    }
    if (!chosen || chosen.size === 0) {
      setError(Object.assign(new Error("Choose a file."), { field: "file" }));
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      const pending = preview.current;
      if (
        confirmMoves &&
        (!pending || pending.kind !== kind || pending.team !== team)
      ) {
        setError(new Error("The team changed. Upload the file again."));
        return;
      }
      const text = confirmMoves && pending ? pending.text : await chosen.text();
      const result = await upload<UploadDone>({
        teamId: team,
        kind,
        text,
        confirmMoves,
      });
      preview.current = result.pending?.length ? { team, kind, text } : null;
      await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      // Rows that were skipped or need a decision stay on screen; a clean upload is a toast.
      if (result.warnings?.length || result.moves?.length) setDone(result);
      else {
        toast(result.summary ?? "File added.");
        onClose();
      }
    } catch (failure) {
      if (denied(failure)) {
        onClose();
        return;
      }
      setError(failure as Error & { field?: string });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const problem = (field: string) =>
    error?.field === field ? error.message : null;
  return (
    <Modal
      className="league-upload"
      title="Upload"
      onClose={onClose}
      busy={busy}
      footer={
        done ? (
          <>
            {done.moves?.length ? (
              <Button
                variant="primary"
                disabled={busy || !done.pending?.length}
                onClick={() => void submit(file, done.pending)}
              >
                Move {plural(done.moves.length, "game")}
              </Button>
            ) : null}
            <Link
              className="button button--quiet"
              disabled={busy}
              to={kind === "schedule" ? "/games" : "/players"}
              search={scopedSearch({}, guild, { team })}
            >
              {kind === "schedule" ? "Open games" : "Open players"}
            </Link>
            <Button disabled={busy} onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="league-upload"
              variant="primary"
              disabled={busy}
            >
              Upload
            </Button>
          </>
        )
      }
    >
      <LeagueStyles />
      {done ? (
        <div className="stack">
          <strong>{selected?.name}</strong>
          <p role="status">{done.summary}</p>
          <RowList label="Rows to check" cells={{}}>
            {uploadLines(done).map(({ line, id, move }) => (
              <ListRow
                key={id}
                name={line}
                className="list-row--wrap"
                meta={move ? "Pending move" : undefined}
              />
            ))}
          </RowList>
        </div>
      ) : (
        <Form
          id="league-upload"
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(file);
          }}
        >
          {teams.length === 1 && <strong>{selected?.name}</strong>}
          {teams.length > 1 && (
            <SelectField
              label="Team"
              required
              disabled={busy}
              value={team}
              onValueChange={(value) => {
                setError(null);
                setTeam(value);
              }}
              options={teams.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
            />
          )}
          <Segmented label="Type" fill>
            <Button
              aria-pressed={kind === "schedule"}
              disabled={busy || selected?.schedule === false}
              onClick={() => {
                setError(null);
                setKind("schedule");
              }}
            >
              Schedule
            </Button>
            <Button
              aria-pressed={kind === "roster"}
              disabled={busy || selected?.roster === false}
              onClick={() => {
                setError(null);
                setKind("roster");
              }}
            >
              Roster
            </Button>
          </Segmented>
          <Field label="File" error={problem("file")}>
            <input
              name="file"
              type="file"
              accept=".csv,.txt,.html,text/*"
              required
              disabled={busy}
              onChange={(event) => {
                setError(null);
                setFile(event.target.files?.[0] ?? null);
              }}
            />
          </Field>
          {error && error.field !== "file" && (
            <Notice tone="error">{error.message}</Notice>
          )}
        </Form>
      )}
      {busy && <InFlight>{done ? "Moving games" : "Uploading"}</InFlight>}
      {done && error && <Notice tone="error">{error.message}</Notice>}
    </Modal>
  );
}

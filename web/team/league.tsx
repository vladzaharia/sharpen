import { Temporal } from "@js-temporal/polyfill";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { RefreshCw, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { Crest, DayBlock } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { ListRow, PageActions, RowList } from "../list";
import { RowMenu, RowMenuItem } from "../row-menu";
import {
  type ServerClock,
  useSessionClock,
  withServerClock,
} from "../session-clock";
import {
  Badge,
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
import { useMutationPost, useWrite } from "../use-write";
import { scopedSearch, useTeamOverview, useWorkspace } from "../workspace";
import { clock, dayLabel, plural, stamp } from "./format";
import { Segmented } from "./segmented";

type View = LeagueView & { timeZone: string; csrf: string; guildId: string };
type Team = View["teams"][number];
type Held = View["held"][number];

/** Current first, then upcoming by start, then ended with the latest first. */
const sortSeasons = (seasons: View["seasons"]) => {
  const rank = (status: string) =>
    status === "running" ? 0 : status === "archived" ? 2 : 1;
  return [...seasons].sort((one, two) =>
    rank(one.status) !== rank(two.status)
      ? rank(one.status) - rank(two.status)
      : rank(one.status) === 2
        ? (two.last ?? 0) - (one.last ?? 0)
        : (one.first ?? Number.POSITIVE_INFINITY) -
          (two.first ?? Number.POSITIVE_INFINITY),
  );
};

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
  const { guild } = useWorkspace();
  const overview = useTeamOverview(guild);
  // No team's source offers a league page: the team pages hold what is left, such as an upload.
  const offered = overview.data?.league;
  const query = useQuery({ ...fetchLeague(guild), enabled: offered === true });
  if (offered === false) return <LeaveLeague guild={guild} />;
  if (overview.isError && !overview.data)
    return (
      <QueryFailure
        error={overview.error}
        retry={() => void overview.refetch()}
      />
    );
  if (overview.isPending || query.isPending)
    return (
      <>
        <PageHeading title="League" />
        <Pending page />
      </>
    );
  return (
    <QueryContent query={overview}>
      {() => (
        <QueryContent query={query}>
          {(data) => <League key={guild} data={data} />}
        </QueryContent>
      )}
    </QueryContent>
  );
}

function League({ data }: { data: View & { serverClock: ServerClock } }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  const [uploading, setUploading] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const now = useSessionClock(
    data.teams.flatMap((team) =>
      team.syncOpensAt === null ? [] : [{ startsAt: team.syncOpensAt }],
    ),
    data.timeZone,
    data.serverClock,
  );
  const cooling = (team: Team) =>
    team.syncOpensAt !== null && team.syncOpensAt > now;
  const blocked = data.paused;
  const syncTeams = data.features.sync
    ? data.teams.filter((team) => team.canSync)
    : [];
  const canUpload = data.uploadTeams.length > 0;
  const canUpdate = syncTeams.length > 0;
  const checking = syncing || write.isPending;
  const seasons = sortSeasons(data.seasons);
  const unlisted =
    data.newSeason &&
    !seasons.some((season) => season.id === data.newSeason?.id)
      ? data.newSeason
      : null;
  const syncOne = (team: Team) =>
    write.mutate(
      { action: "sync-now", teamId: team.id },
      {
        onSuccess: () => toast(`Checking the league for ${team.name}.`),
        onError: (error) => toast(message(error), "error"),
      },
    );
  // One team at a time: each answer is its own refusal or success.
  const syncAll = async () => {
    if (syncing || write.isPending || blocked) return;
    setSyncing(true);
    let started = 0;
    let refusal = "";
    for (const team of syncTeams.filter((item) => !cooling(item)))
      try {
        await write.mutateAsync({ action: "sync-now", teamId: team.id });
        started++;
      } catch (error) {
        refusal ||= message(error);
      }
    setSyncing(false);
    if (started) toast(`Checking the league for ${plural(started, "team")}.`);
    if (refusal) toast(refusal, "error");
  };
  return (
    <>
      <PageHeading title="League">
        <PageActions
          primary={
            canUpdate ? (
              <Button
                variant="primary"
                data-tour="league-update"
                aria-busy={checking || undefined}
                disabled={checking || blocked || syncTeams.every(cooling)}
                onClick={() => void syncAll()}
              >
                {checking ? (
                  <InFlight>
                    <span className="sr-only">Updating</span>
                  </InFlight>
                ) : (
                  <RefreshCw size={14} aria-hidden />
                )}
                {LEAGUE_UPDATE_ALL}
              </Button>
            ) : canUpload && data.teams.length > 0 ? (
              <Button variant="primary" onClick={() => setUploading("")}>
                <Upload size={16} aria-hidden />
                Upload
              </Button>
            ) : undefined
          }
        >
          {canUpload && (canUpdate || data.teams.length === 0) && (
            <RowMenuItem onClick={() => setUploading("")}>Upload</RowMenuItem>
          )}
          <RowMenuItem
            render={
              <Link to="/sync-history" search={scopedSearch({}, guild)} />
            }
          >
            Sync history
          </RowMenuItem>
        </PageActions>
      </PageHeading>
      <div className="stack league-desk">
        {data.notices.map((notice) => (
          <Notice key={notice.text} tone={notice.tone}>
            {notice.text}
          </Notice>
        ))}
        {unlisted && (
          <Notice>
            New season found: {unlisted.name}.{" "}
            <Link
              to="/league/seasons/$seasonId"
              params={{ seasonId: unlisted.id }}
              search={scopedSearch({}, guild)}
            >
              Set up season
            </Link>
          </Notice>
        )}
        {data.teams.length === 0 ? (
          <Panel>
            <Empty
              action={
                <Link
                  className="button"
                  to="/settings/$section"
                  params={{ section: "teams" }}
                  search={scopedSearch({}, guild)}
                >
                  {LINK_A_TEAM}
                </Link>
              }
            >
              {LEAGUE_NO_TEAM_LINKED(data.features.sources[0]?.name ?? "")}
            </Empty>
          </Panel>
        ) : (
          <>
            {data.held.length > 0 && (
              <Panel title={`Changes to review · ${data.held.length}`}>
                <RowList
                  label="Changes to review"
                  cells={{ lead: true, action: true, last: true }}
                >
                  {data.held.map((row) => (
                    <HeldRow
                      key={`${row.id}-${row.seenAt}`}
                      row={row}
                      data={data}
                    />
                  ))}
                </RowList>
              </Panel>
            )}
            <div className="league-columns">
              <Panel title="Teams">
                <RowList
                  label="Teams"
                  cells={{ lead: true, badge: true, last: true }}
                >
                  {data.teams.map((team) => (
                    <ListRow
                      key={team.id}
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
                          search={scopedSearch({}, guild)}
                        />
                      }
                      meta={[
                        team.leagueTeam === team.name ? null : team.leagueTeam,
                        team.season,
                        cooling(team) && team.syncOpensAt !== null
                          ? `Next update ${clock(team.syncOpensAt, data.timeZone)}`
                          : team.lastSync
                            ? `${LEAGUE_UPDATED} ${stamp(team.lastSync, data.timeZone)}`
                            : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      badge={<Problem team={team} data={data} />}
                      menu={
                        <RowMenu
                          label={`Actions for ${team.name}`}
                          disabled={
                            !syncTeams.includes(team) &&
                            !data.uploadTeams.some(
                              (item) => item.id === team.id,
                            )
                          }
                        >
                          {syncTeams.includes(team) && (
                            <RowMenuItem
                              disabled={
                                write.isPending ||
                                syncing ||
                                blocked ||
                                cooling(team)
                              }
                              onClick={() => syncOne(team)}
                            >
                              {LEAGUE_UPDATE_NOW}
                            </RowMenuItem>
                          )}
                          {data.uploadTeams.some(
                            (item) => item.id === team.id,
                          ) && (
                            <RowMenuItem onClick={() => setUploading(team.id)}>
                              Upload file
                            </RowMenuItem>
                          )}
                        </RowMenu>
                      }
                    />
                  ))}
                </RowList>
              </Panel>
              {data.seasons.length > 0 && (
                <Panel title="Seasons">
                  <RowList
                    label="Seasons"
                    cells={{
                      badge: true,
                      action: Boolean(data.newSeason),
                      last: true,
                    }}
                  >
                    {seasons.map((season) => (
                      <ListRow
                        key={season.id}
                        name={season.name}
                        meta={
                          season.first !== null && season.last !== null
                            ? `${dayLabel(season.first, data.timeZone).slice(4)} – ${dayLabel(season.last, data.timeZone).slice(4)}`
                            : undefined
                        }
                        action={
                          season.id === data.newSeason?.id && (
                            <Link
                              className="button button--primary"
                              to="/league/seasons/$seasonId"
                              params={{ seasonId: season.id }}
                              search={scopedSearch({}, guild)}
                            >
                              Set up season
                            </Link>
                          )
                        }
                        open={
                          season.id !== data.newSeason?.id ? (
                            <Link
                              to="/league/seasons/$seasonId"
                              params={{ seasonId: season.id }}
                              search={scopedSearch({}, guild)}
                            />
                          ) : undefined
                        }
                        badge={
                          season.status === "archived" ? (
                            <Badge>Ended</Badge>
                          ) : null
                        }
                      />
                    ))}
                  </RowList>
                </Panel>
              )}
            </div>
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
    </>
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
  if (one === null || two === null) return ["Not set", "Not set"];
  const sameDay = dayLabel(one, timeZone) === dayLabel(two, timeZone);
  const show = sameDay ? clock : stamp;
  return [show(one, timeZone), show(two, timeZone)];
}

type Score = {
  for: number | null;
  against: number | null;
  result: string | null;
};
const scoreText = (value: unknown) => {
  const one = value as Score | null;
  if (!one || one.for === null || one.against === null) return "No score";
  const word = one.result ? RESULT_WORDS[one.result] : undefined;
  return `${word ? `${word} ` : ""}${one.for}–${one.against}`;
};

const plain = (value: unknown) =>
  typeof value === "string" && value ? value : "None";

function HeldChange({ row, data }: { row: Held; data: View }) {
  const league = row.league as unknown;
  const yours = row.yours as unknown;
  if (row.kind === "edited") {
    const [one, two] =
      row.field === "time"
        ? heldTimes(row, data.timeZone)
        : row.field === "status"
          ? [
              STATUS_WORDS[String(league)] ?? "Changed",
              STATUS_WORDS[String(yours)] ?? "Changed",
            ]
          : [plain(league), plain(yours)];
    return (
      <span className="league-game">
        {FIELD_NOTE[row.field] ?? "Detail"} ·{" "}
        <span>
          {row.source === "rink" ? RINK_SCHEDULE : "League"}: {one} · Yours:{" "}
          {two}
        </span>
      </span>
    );
  }
  if (row.kind === "result")
    return (
      <span className="league-game">
        Result ·{" "}
        <span>
          League: {scoreText(league)} · Yours: {scoreText(yours)}
        </span>
      </span>
    );
  if (row.kind === "missing") return <span>Not on the league schedule</span>;
  if (row.kind === "adopt") return <span>League has this game</span>;
  return <span>No longer on the league roster</span>;
}

const ACTIONS: Record<string, [string, string]> = {
  edited: [USE_LEAGUE, KEEP_OURS],
  result: [USE_LEAGUE, KEEP_OURS],
  missing: ["Cancel game", "Keep"],
  adopt: ["Merge", "Keep both"],
  roster_removed: ["Remove from team", "Keep"],
};

function HeldRow({ row, data }: { row: Held; data: View }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  const [confirming, setConfirming] = useState(false);
  const [picked, setPicked] = useState("");
  const [apply, keep] =
    row.kind === "edited" && row.source === "rink"
      ? [USE_RINK_SCHEDULE, KEEP_OURS]
      : (ACTIONS[row.kind] ?? [USE_LEAGUE, KEEP_OURS]);
  const removal = row.kind === "roster_removed";
  const destructive = row.kind === "missing" || removal;
  const merge = row.kind === "adopt";
  const multiple = merge && row.candidates.length > 1;
  const target = multiple
    ? row.candidates.find((game) => game.id === picked)?.id
    : row.candidates[0]?.id;
  const gameName =
    [row.team, row.opponent].filter(Boolean).join(" vs ") || "Game";
  const name = removal
    ? [row.player, row.team].filter(Boolean).join(" · ")
    : gameName;
  const date = row.startsAt ? gameDateTime(row.startsAt, data.timeZone) : null;
  const subject =
    FIELD_NOTE[row.field] ??
    (removal
      ? "Roster change"
      : merge
        ? "Duplicate game"
        : destructive
          ? "Missing game"
          : "Result");
  const decide = (decision: "apply" | "keep") => {
    if (write.isPending || (decision === "apply" && multiple && !target))
      return;
    write.mutate(
      {
        action: "league-decide",
        id: row.id,
        decision,
        target: decision === "apply" ? target : undefined,
        seenAt: row.seenAt ?? undefined,
      },
      {
        onSuccess: () => {
          setConfirming(false);
          toast(decision === "keep" ? "Kept." : "Saved.");
        },
        onError: (error) => {
          if (!confirming) toast(message(error), "error");
        },
      },
    );
  };
  return (
    <>
      <ListRow
        name={name}
        lead={
          date ? (
            <DayBlock
              weekday={date.toLocaleString("en-US", { month: "short" })}
              date={date.day}
            />
          ) : row.team ? (
            <Crest team={{ name: row.team }} size={32} decorative />
          ) : null
        }
        meta={
          <>
            {row.startsAt && row.field !== "time" && (
              <>{clock(row.startsAt, data.timeZone)} · </>
            )}
            <HeldChange row={row} data={data} />
          </>
        }
        action={
          <Button
            variant={destructive ? "danger" : "primary"}
            disabled={write.isPending}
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
        }
        menu={
          <RowMenu
            label={[
              `Review ${name}`,
              subject,
              row.startsAt && stamp(row.startsAt, data.timeZone),
            ]
              .filter(Boolean)
              .join(" · ")}
            disabled={write.isPending}
          >
            <RowMenuItem onClick={() => decide("keep")}>{keep}</RowMenuItem>
          </RowMenu>
        }
      />
      {confirming && (
        <ConfirmDialog
          title={
            removal
              ? `Remove ${row.player || "player"} from ${row.team || "the team"}?`
              : merge
                ? `Merge ${name}?`
                : `Cancel ${name}?`
          }
          tone={destructive ? "danger" : "primary"}
          confirm={apply}
          disabled={multiple && !target}
          busy={write.isPending}
          onClose={() => setConfirming(false)}
          error={write.error}
          onConfirm={() => decide("apply")}
        >
          {row.startsAt && <p>{stamp(row.startsAt, data.timeZone)}</p>}
          {multiple ? (
            <SelectField
              label="Game to merge"
              value={picked}
              onValueChange={setPicked}
              empty="Choose a game"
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
}

type UploadDone = {
  summary?: string;
  warnings?: string[];
  moves?: string[];
  pending?: { gameId: string; from: number; to: number }[];
};

export function UploadFile({
  csrf,
  teams,
  initialTeam,
  guild,
  onClose,
}: {
  csrf: string;
  teams: { id: string; name: string }[];
  initialTeam: string;
  guild: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const upload = useMutationPost("/api/team/upload", guild, csrf);
  const sending = useRef(false);
  const [team, setTeam] = useState(initialTeam || (teams[0]?.id ?? ""));
  const [kind, setKind] = useState("schedule");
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
    if (!teams.some((item) => item.id === team)) {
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
      const result = await upload<UploadDone>({
        teamId: team,
        kind,
        text: await chosen.text(),
        confirmMoves,
      });
      await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      // Rows that were skipped or need a decision stay on screen; a clean upload is a toast.
      if (result.warnings?.length || result.moves?.length) setDone(result);
      else {
        toast(result.summary ?? "File added.");
        onClose();
      }
    } catch (failure) {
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
            {kind === "schedule" ? (
              <Link
                className="button button--quiet"
                to="/games"
                search={scopedSearch({}, guild)}
              >
                Open games
              </Link>
            ) : (
              <Link
                className="button button--quiet"
                to="/players"
                search={scopedSearch({}, guild)}
              >
                Open players
              </Link>
            )}
            <Button disabled={busy} onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <Button
            type="submit"
            form="league-upload"
            variant="primary"
            disabled={busy}
          >
            Upload
          </Button>
        )
      }
    >
      {done ? (
        <div className="stack">
          <p role="status">{done.summary}</p>
          <RowList label="Rows to check" cells={{}}>
            {[...(done.moves ?? []), ...(done.warnings ?? [])].map((line) => (
              <ListRow key={line} name={line} />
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
              disabled={busy}
              onClick={() => {
                setError(null);
                setKind("schedule");
              }}
            >
              Schedule
            </Button>
            <Button
              aria-pressed={kind === "roster"}
              disabled={busy}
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

import { Temporal } from "@js-temporal/polyfill";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Upload } from "lucide-react";
import { useEffect, useState } from "react";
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
import type { LeagueView } from "../../src/team/league/page";
import { DEFAULT_TIMEZONE } from "../../src/zones";
import { Crest } from "../brand";
import { ApiError, get, post, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { ListRow, RowList } from "../list";
import { RowMenu, RowMenuItem } from "../row-menu";
import {
  type ServerClock,
  useSessionClock,
  withServerClock,
} from "../session-clock";
import {
  Badge,
  Button,
  Empty,
  Field,
  Form,
  Modal,
  Notice,
  PageHeading,
  Panel,
  Pending,
  SelectField,
  StatusBadge,
  Table,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useTeamOverview, useWorkspace } from "../workspace";
import { clock, dayLabel, plural, stamp } from "./format";
import { Segmented } from "./segmented";

type View = LeagueView & { timeZone: string; csrf: string; guildId: string };
type Team = View["teams"][number];
type Held = View["held"][number];
/** The server's read may carry a team's logo emoji; without it the lettered crest shows. */
type LeagueTeam = Team & { logo_emoji_id?: string | null };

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
  if (overview.isError)
    return (
      <QueryFailure
        error={overview.error}
        retry={() => void overview.refetch()}
      />
    );
  if (query.isPending)
    return (
      <>
        <PageHeading title="League" />
        <Pending page />
      </>
    );
  return (
    <QueryContent query={query}>
      {(data) => <League data={data} />}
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
    setSyncing(true);
    let started = 0;
    let refusal = "";
    for (const team of data.teams.filter((item) => !cooling(item)))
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
        <Link to="/sync-history" search={scopedSearch({}, guild)}>
          Sync history
        </Link>
        {data.features.sync && data.teams.length > 0 && (
          <Button
            data-tour="league-update"
            disabled={syncing || blocked || data.teams.every(cooling)}
            onClick={() => void syncAll()}
          >
            {LEAGUE_UPDATE_ALL}
          </Button>
        )}
        {data.uploadTeams.length > 0 && data.teams.length > 0 && (
          <Button variant="primary" onClick={() => setUploading("")}>
            <Upload size={16} aria-hidden /> Upload
          </Button>
        )}
      </PageHeading>
      <div className="stack">
        {data.notices.map((notice) => (
          <Notice key={notice.text} tone={notice.tone}>
            {notice.text}
          </Notice>
        ))}
        {data.newSeason && (
          <Notice>
            New season found: {data.newSeason.name}.{" "}
            <Link
              to="/league/seasons/$seasonId"
              params={{ seasonId: data.newSeason.id }}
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
                <Table
                  label="Changes to review"
                  wide
                  widths={["34%", "38%", "28%"]}
                  headers={["Game", "Change", ""]}
                  rows={data.held.map((row) => ({
                    key: row.id,
                    cells: [
                      <HeldGame key="game" row={row} data={data} />,
                      <HeldChange key="change" row={row} data={data} />,
                      <HeldActions
                        key="actions"
                        row={row}
                        guild={guild}
                        csrf={data.csrf}
                      />,
                    ],
                  }))}
                />
              </Panel>
            )}
            <Panel title="Teams">
              <RowList
                label="Teams"
                cells={{ lead: true, badge: true, last: true }}
              >
                {(data.teams as LeagueTeam[]).map((team) => (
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
                    className="league-team-row"
                    badge={<Problem team={team} data={data} />}
                    menu={
                      <RowMenu label={`Actions for ${team.name}`}>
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
                        <RowMenuItem onClick={() => setUploading(team.id)}>
                          Upload file
                        </RowMenuItem>
                      </RowMenu>
                    }
                  />
                ))}
              </RowList>
            </Panel>
            {data.seasons.length > 0 && (
              <Panel title="Seasons">
                <RowList label="Seasons" cells={{ badge: true, last: true }}>
                  {sortSeasons(data.seasons).map((season) => (
                    <ListRow
                      key={season.id}
                      name={season.name}
                      meta={
                        season.first !== null && season.last !== null
                          ? `${dayLabel(season.first, data.timeZone).slice(4)} – ${dayLabel(season.last, data.timeZone).slice(4)}`
                          : undefined
                      }
                      open={
                        <Link
                          to="/league/seasons/$seasonId"
                          params={{ seasonId: season.id }}
                          search={scopedSearch({}, guild)}
                        />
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
          </>
        )}
      </div>
      {uploading !== null && (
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

function HeldGame({ row, data }: { row: Held; data: View }) {
  if (row.kind === "roster_removed")
    return <span>{[row.team, row.player].filter(Boolean).join(" · ")}</span>;
  return (
    <span className="league-game">
      <span>
        {row.team}
        {row.opponent ? ` vs ${row.opponent}` : ""}
      </span>
      {row.startsAt && (
        <span className="muted">
          {dayLabel(row.startsAt, data.timeZone)},{" "}
          {clock(row.startsAt, data.timeZone)}
        </span>
      )}
    </span>
  );
}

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
        <span className="muted">{FIELD_NOTE[row.field] ?? "Detail"}</span>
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
        <span className="muted">Result</span>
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

function HeldActions({
  row,
  guild,
  csrf,
}: {
  row: Held;
  guild: string;
  csrf: string;
}) {
  const write = useWrite(guild, csrf, "team");
  const [apply, keep] =
    row.kind === "edited" && row.source === "rink"
      ? [USE_RINK_SCHEDULE, KEEP_OURS]
      : (ACTIONS[row.kind] ?? [USE_LEAGUE, KEEP_OURS]);
  const destructive = row.kind === "missing" || row.kind === "roster_removed";
  const decide = (decision: "apply" | "keep", target?: string) =>
    write.mutate(
      {
        action: "league-decide",
        id: row.id,
        decision,
        target,
        seenAt: row.seenAt ?? undefined,
      },
      { onError: (error) => toast(message(error), "error") },
    );
  const merges =
    row.kind === "adopt" && row.candidates.length > 1 ? row.candidates : null;
  return (
    <span className="league-actions">
      {merges ? (
        merges.map((game) => (
          <Button
            key={game.id}
            disabled={write.isPending}
            onClick={() => decide("apply", game.id)}
          >
            {apply} {dayLabel(game.startsAt)}
          </Button>
        ))
      ) : (
        <Button
          variant={destructive ? "danger" : "primary"}
          disabled={write.isPending}
          onClick={() => decide("apply", row.candidates[0]?.id)}
        >
          {apply}
        </Button>
      )}
      <Button disabled={write.isPending} onClick={() => decide("keep")}>
        {keep}
      </Button>
    </span>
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
    setError(null);
    if (!chosen || chosen.size === 0) {
      setError(Object.assign(new Error("Choose a file."), { field: "file" }));
      return;
    }
    setBusy(true);
    try {
      const result = await post<UploadDone>("/api/team/upload", guild, csrf, {
        requestId: crypto.randomUUID(),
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
                disabled={busy}
                onClick={() => void submit(file, done.pending)}
              >
                Move {plural(done.moves.length, "game")}
              </Button>
            ) : null}
            <Link to="/games" search={scopedSearch({}, guild)}>
              Open games
            </Link>
            <Button onClick={onClose}>Done</Button>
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
          <p>{done.summary}</p>
          <ul aria-label="Rows to check">
            {[...(done.moves ?? []), ...(done.warnings ?? [])].map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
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
          <SelectField
            label="Team"
            required
            value={team}
            onValueChange={setTeam}
            options={teams.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
          />
          <Segmented label="Type">
            <Button
              aria-pressed={kind === "schedule"}
              onClick={() => setKind("schedule")}
            >
              Schedule
            </Button>
            <Button
              aria-pressed={kind === "roster"}
              onClick={() => setKind("roster")}
            >
              Roster
            </Button>
          </Segmented>
          <Field label="File" error={problem("file")}>
            <input
              name="file"
              type="file"
              accept=".csv,.txt,.html,text/*"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </Field>
          {error && !error.field && (
            <p className="field-error">{error.message}</p>
          )}
        </Form>
      )}
      {done && error && !error.field && (
        <p className="field-error">{error.message}</p>
      )}
    </Modal>
  );
}

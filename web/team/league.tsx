import { Temporal } from "@js-temporal/polyfill";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Upload } from "lucide-react";
import { useState } from "react";
import type { LeagueView } from "../../src/team/league/page";
import { DEFAULT_TIMEZONE } from "../../src/zones";
import { ApiError, get, post, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import {
  Badge,
  Button,
  Empty,
  Failure,
  Field,
  Form,
  Modal,
  Notice,
  PageHeading,
  Panel,
  SelectField,
  Table,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { clock, dayLabel, plural, stamp } from "./format";
import { Segmented } from "./segmented";

type View = LeagueView & { timeZone: string; csrf: string; guildId: string };
type Team = View["teams"][number];
type Held = View["held"][number];

const leagueKey = (guild: string) => [...workspaceKey(guild), "team-league"];
const fetchLeague = (guild: string) => ({
  queryKey: leagueKey(guild),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<View>("/api/team/league", { guild, signal }),
  retry: (count: number, error: Error) =>
    !(error instanceof ApiError && error.status < 500) && count < 2,
});

const message = (error: unknown) =>
  error instanceof Error ? error.message : "Couldn’t do that. Try again.";

export function LeaguePage() {
  const { guild } = useWorkspace();
  const query = useQuery(fetchLeague(guild));
  if (query.isError && query.data === undefined)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return (
    <QueryContent query={query}>
      {(data) => <League data={data} />}
    </QueryContent>
  );
}

function League({ data }: { data: View }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [now] = useState(() => Math.floor(Date.now() / 1000));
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
  const limit = requestLimit(data);
  const hasProblem = data.teams.some((team) => team.problem);
  const hasResult = data.runs.some((run) => run.outcome in OUTCOMES);
  return (
    <>
      <PageHeading title="League">
        <Button
          disabled={syncing || blocked || data.teams.every(cooling)}
          onClick={() => void syncAll()}
        >
          Sync all
        </Button>
        <Button
          variant="primary"
          disabled={data.uploadTeams.length === 0}
          onClick={() => setUploading(true)}
        >
          <Upload size={16} aria-hidden /> Upload
        </Button>
      </PageHeading>
      <div className="stack">
        {data.notices.map((notice) => (
          <Notice key={notice.text} tone={notice.tone}>
            {notice.text}
          </Notice>
        ))}
        {limit && <Notice tone="warning">{limit}</Notice>}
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
            <Empty>No teams linked to a league.</Empty>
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
              <Table
                label="Teams"
                wide
                widths={
                  hasProblem
                    ? ["17%", "24%", "20%", "23%", "16%"]
                    : ["24%", "32%", "28%", "16%"]
                }
                headers={[
                  "Team",
                  "League team",
                  "Last sync",
                  ...(hasProblem ? ["Problem"] : []),
                  "",
                ]}
                rows={data.teams.map((team) => ({
                  key: team.id,
                  cells: [
                    team.name,
                    <span key="league">
                      {team.leagueTeam ?? ""}
                      {team.season && (
                        <span className="muted"> · {team.season}</span>
                      )}
                    </span>,
                    team.lastSync ? stamp(team.lastSync, data.timeZone) : "",
                    ...(hasProblem
                      ? [<Problem key="problem" team={team} data={data} />]
                      : []),
                    <Button
                      key="sync"
                      disabled={
                        write.isPending || syncing || blocked || cooling(team)
                      }
                      onClick={() => syncOne(team)}
                    >
                      Sync now
                    </Button>,
                  ],
                }))}
              />
            </Panel>
            {data.seasons.length > 0 && (
              <Panel title="Seasons">
                <Table
                  label="Seasons"
                  widths={["40%", "60%"]}
                  headers={["Season", "Games"]}
                  rows={data.seasons.map((season) => ({
                    key: season.id,
                    cells: [
                      <Link
                        key="season"
                        to="/league/seasons/$seasonId"
                        params={{ seasonId: season.id }}
                        search={scopedSearch({}, guild)}
                      >
                        {season.name}
                      </Link>,
                      season.first !== null && season.last !== null
                        ? `${dayLabel(season.first, data.timeZone).slice(4)} – ${dayLabel(season.last, data.timeZone).slice(4)}`
                        : "",
                    ],
                  }))}
                />
              </Panel>
            )}
            {data.runs.length > 0 && (
              <details className="panel disclosure">
                <summary>
                  Runs
                  <ChevronRight
                    size={17}
                    className="disclosure-icon"
                    aria-hidden
                  />
                </summary>
                <div className="disclosure-body">
                  <Table
                    label="Runs"
                    wide
                    widths={
                      hasResult
                        ? ["24%", "22%", "16%", "18%", "20%"]
                        : ["30%", "28%", "20%", "22%"]
                    }
                    headers={[
                      "When",
                      "Team",
                      "Trigger",
                      ...(hasResult ? ["Result"] : []),
                      "Changes",
                    ]}
                    numeric={[hasResult ? 4 : 3]}
                    rows={data.runs.map((run, index) => ({
                      key: `${run.at}:${index}`,
                      cells: [
                        stamp(run.at, data.timeZone),
                        run.team ?? "",
                        run.trigger,
                        ...(hasResult
                          ? [<Outcome key="result" outcome={run.outcome} />]
                          : []),
                        run.changes
                          ? `${run.changes}${run.held ? ` · ${run.held} to review` : ""}`
                          : run.held
                            ? `${run.held} to review`
                            : "",
                      ],
                    }))}
                  />
                </div>
              </details>
            )}
          </>
        )}
      </div>
      {uploading && (
        <UploadFile
          data={data}
          guild={guild}
          onClose={() => setUploading(false)}
        />
      )}
    </>
  );
}

function Problem({ team, data }: { team: Team; data: View }) {
  if (!team.problem) return null;
  if (team.problem.kind === "failed") return <Badge tone="error">Failed</Badge>;
  if (team.problem.kind === "retrying")
    return (
      <Badge tone="warning">
        Retrying {clock(team.problem.at, data.timeZone)}
      </Badge>
    );
  return <Badge tone="warning">Stale</Badge>;
}

const OUTCOMES: Record<string, { label: string; tone?: "error" | "warning" }> =
  {
    failed: { label: "Failed", tone: "error" },
    retry: { label: "Retrying", tone: "warning" },
    skipped: { label: "Skipped" },
  };

function Outcome({ outcome }: { outcome: string }) {
  const shown = OUTCOMES[outcome];
  if (!shown) return null;
  return shown.tone ? (
    <Badge tone={shown.tone}>{shown.label}</Badge>
  ) : (
    <span className="muted">{shown.label}</span>
  );
}

/** The request budget is shown only once a limit is close. */
function requestLimit(data: View) {
  if (!data.requests) return null;
  const { server, all } = data.requests;
  const near = (one: { sent: number; budget: number }) =>
    one.budget > 0 && one.sent / one.budget >= 0.8;
  if (near(server))
    return `This server has used ${server.sent} of ${server.budget} requests today`;
  if (near(all))
    return `All servers have used ${all.sent} of ${all.budget} requests today`;
  return null;
}

const FIELD_NOTE: Record<string, string> = {
  time: "Time",
  rink: "Rink",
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
const wallSeconds = (value: unknown) => {
  const [date = "", time = ""] = String(value).split(" ");
  try {
    return (
      Temporal.ZonedDateTime.from(`${date}T${time}[${DEFAULT_TIMEZONE}]`)
        .epochMilliseconds / 1000
    );
  } catch {
    return null;
  }
};

/** Times on one day show the clock; a move to another day shows the day too. */
function heldTimes(league: unknown, yours: unknown, timeZone: string) {
  const one = wallSeconds(league);
  const two = wallSeconds(yours);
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
        ? heldTimes(league, yours, data.timeZone)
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
          League: {one} · Yours: {two}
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
  edited: ["Use league", "Keep mine"],
  result: ["Use league", "Keep mine"],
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
  const [apply, keep] = ACTIONS[row.kind] ?? ["Use league", "Keep mine"];
  const destructive = row.kind === "missing" || row.kind === "roster_removed";
  const decide = (decision: "apply" | "keep", target?: string) =>
    write.mutate(
      { action: "league-decide", id: row.id, decision, target },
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

function UploadFile({
  data,
  guild,
  onClose,
}: {
  data: View;
  guild: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [team, setTeam] = useState(data.uploadTeams[0]?.id ?? "");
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
      const result = await post<UploadDone>(
        "/api/team/upload",
        guild,
        data.csrf,
        {
          requestId: crypto.randomUUID(),
          teamId: team,
          kind,
          text: await chosen.text(),
          confirmMoves,
        },
      );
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
            options={data.uploadTeams.map((item) => ({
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

/** Settings: League connection (design 8.3). The fetch scope is the administrator's. */
export function LeagueConnectionPanel({
  csrf,
  scope,
  editable,
}: {
  csrf: string;
  scope: string;
  editable: boolean;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, csrf, "team");
  const query = useQuery(fetchLeague(guild));
  const globalOff = query.data?.connection.global === "off";
  const choices = [
    ["off", "Off"],
    ["schedule", "Schedule only"],
    ["full", "Schedule, rosters and results"],
  ] as const;
  return (
    <Panel title="League connection">
      <div className="stack">
        <Segmented label="Fetch">
          {choices.map(([value, label]) => (
            <Button
              key={value}
              aria-pressed={scope === value}
              disabled={!editable || write.isPending}
              onClick={() =>
                scope !== value &&
                write.mutate(
                  { action: "league-scope", scope: value },
                  {
                    onSuccess: () => toast("League connection saved."),
                    onError: (error) => toast(message(error), "error"),
                  },
                )
              }
            >
              {label}
            </Button>
          ))}
        </Segmented>
        {globalOff && (
          <Notice tone="warning">Fetching is off for every server</Notice>
        )}
      </div>
    </Panel>
  );
}

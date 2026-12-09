import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { useState } from "react";
import type { LeagueView } from "../../src/team/league/page";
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
import { useWorkspace } from "../workspace";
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
    for (const team of data.teams)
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
        <Button
          disabled={syncing || data.teams.length === 0}
          onClick={() => void syncAll()}
        >
          Sync all
        </Button>
        <Button
          variant="primary"
          disabled={data.teams.length === 0}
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
                widths={["17%", "24%", "20%", "23%", "16%"]}
                headers={["Team", "League team", "Last sync", "Problem", ""]}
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
                    <Problem key="problem" team={team} data={data} />,
                    <Button
                      key="sync"
                      disabled={write.isPending || syncing}
                      onClick={() => syncOne(team)}
                    >
                      Sync Now
                    </Button>,
                  ],
                }))}
              />
            </Panel>
            {data.requests && data.connection.host && (
              <Panel title={data.connection.host}>
                <p className="league-requests">
                  <span className="muted">Requests today</span> This server{" "}
                  {data.requests.server.sent} of {data.requests.server.budget} ·
                  All servers {data.requests.all.sent} of{" "}
                  {data.requests.all.budget}
                </p>
              </Panel>
            )}
            {data.runs.length > 0 && (
              <details className="panel disclosure">
                <summary>Runs</summary>
                <div className="disclosure-body">
                  <Table
                    label="Runs"
                    wide
                    widths={["24%", "22%", "16%", "18%", "20%"]}
                    headers={["When", "Team", "Trigger", "Result", "Changes"]}
                    numeric={[4]}
                    rows={data.runs.map((run, index) => ({
                      key: `${run.at}:${index}`,
                      cells: [
                        stamp(run.at, data.timeZone),
                        run.team ?? "",
                        run.trigger,
                        <Outcome key="result" outcome={run.outcome} />,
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

function Outcome({ outcome }: { outcome: string }) {
  if (outcome === "failed") return <Badge tone="error">Failed</Badge>;
  if (outcome === "retry") return <Badge tone="warning">Retrying</Badge>;
  if (outcome === "skipped") return <span className="muted">Skipped</span>;
  return null;
}

const hhmm = (value: unknown) => String(value).slice(-5);
const FIELD_NOTE: Record<string, string> = {
  rink: "Rink",
  opponent: "Opponent",
  status: "Status",
};
const text = (value: unknown) =>
  typeof value === "string"
    ? value.charAt(0).toUpperCase() + value.slice(1)
    : String(value ?? "");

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

function HeldChange({ row }: { row: Held; data: View }) {
  const league = row.league as unknown;
  const yours = row.yours as unknown;
  if (row.kind === "edited") {
    const time = row.field === "time";
    return (
      <span>
        {!time && `${FIELD_NOTE[row.field] ?? row.field}: `}
        League {time ? hhmm(league) : text(league)} · Yours{" "}
        {time ? hhmm(yours) : text(yours)}
      </span>
    );
  }
  if (row.kind === "result") {
    const score = (value: unknown) => {
      const one = value as { for: number | null; against: number | null };
      return `${one.for}–${one.against}`;
    };
    return (
      <span>
        League {score(league)} · Yours {score(yours)}
      </span>
    );
  }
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
          variant="primary"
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
  const [team, setTeam] = useState(data.teams[0]?.id ?? "");
  const [kind, setKind] = useState("schedule");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<(Error & { field?: string }) | null>(null);
  const submit = async (form: FormData) => {
    const file = form.get("file");
    setError(null);
    if (!(file instanceof File) || file.size === 0) {
      setError(Object.assign(new Error("Choose a file."), { field: "file" }));
      return;
    }
    setBusy(true);
    try {
      await post("/api/team/upload", guild, data.csrf, {
        requestId: crypto.randomUUID(),
        teamId: team,
        kind,
        text: await file.text(),
      });
      toast("File added.");
      await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      onClose();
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
        <Button
          type="submit"
          form="league-upload"
          variant="primary"
          disabled={busy}
        >
          Upload
        </Button>
      }
    >
      <Form
        id="league-upload"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(new FormData(event.currentTarget));
        }}
      >
        <SelectField
          label="Team"
          required
          value={team}
          onValueChange={setTeam}
          options={data.teams.map((item) => ({
            value: item.id,
            label: item.name,
          }))}
        />
        <Segmented label="File">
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
          <input name="file" type="file" accept=".csv,.txt,.html,text/*" />
        </Field>
        {error && !error.field && (
          <p className="field-error">{error.message}</p>
        )}
      </Form>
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
    ["schedule", "Schedule"],
    ["full", "Full"],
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
          <Notice tone="warning">Fetching is off for every server.</Notice>
        )}
      </div>
    </Panel>
  );
}

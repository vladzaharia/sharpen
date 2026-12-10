import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { placeWords } from "../../src/copy";
import type { gamesView } from "../../src/team/games";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import { TeamLogo } from "../teams";
import {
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
  StatusBadge,
  Table,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import {
  calledOffKey,
  clock,
  dayLabel,
  foldChoices,
  monthLabel,
  plural,
  zoneLabel,
} from "./format";
import { Segmented } from "./segmented";

type View = ReturnType<typeof gamesView> & {
  timeZone: string;
  csrf: string;
  guildId: string;
};
type Game = View["games"][number];
type TeamRef = View["teams"][number];

const PROBLEMS = {
  failed: "post-failed",
  held: "held",
  channel: "no-channel",
} as const;

const KIND_NOTE: Record<string, string> = {
  scrimmage: "Scrimmage",
  practice: "Practice",
  playoff: "Playoff",
};

export function GamesPage() {
  const { guild } = useWorkspace();
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-games"],
    queryFn: ({ signal }) => get<View>("/api/team/games", { guild, signal }),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isError && query.data === undefined)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return (
    <QueryContent query={query}>{(data) => <Games data={data} />}</QueryContent>
  );
}

function Games({ data }: { data: View }) {
  const { guild } = useWorkspace();
  const [team, setTeam] = useState("");
  const [season, setSeason] = useState(data.season ?? "");
  const [show, setShow] = useState<"upcoming" | "past">("upcoming");
  const upcoming = show === "upcoming";
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const logo = useMemo(
    () => new Map(data.teams.map((item) => [item.id, item])),
    [data.teams],
  );
  const names = useMemo(
    () => new Map(data.teams.map((item) => [item.id, item.name])),
    [data.teams],
  );
  const needle = search.trim().toLowerCase();
  const shown = useMemo(() => {
    const rows = data.games.filter((game) => {
      if (team && game.team_id !== team) return false;
      if (season && game.season_ref && game.season_ref !== season) return false;
      const over = game.ends_at < data.now;
      if (over === upcoming) return false;
      return (
        !needle ||
        game.opponent.toLowerCase().includes(needle) ||
        game.rink.toLowerCase().includes(needle)
      );
    });
    return upcoming ? rows : [...rows].reverse();
  }, [data.games, data.now, team, season, upcoming, needle]);
  const nextId = shown.find(
    (game) =>
      game.ends_at >= data.now &&
      (game.status === "scheduled" || game.status === "postponed"),
  )?.id;
  const months = useMemo(() => {
    const groups = new Map<string, Game[]>();
    for (const game of shown) {
      const key = monthLabel(game.starts_at, data.timeZone);
      groups.set(key, [...(groups.get(key) ?? []), game]);
    }
    return [...groups];
  }, [shown, data.timeZone]);
  const root = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  // Open on the next game once, not on every refresh.
  useEffect(() => {
    if (scrolled.current || !nextId) return;
    scrolled.current = true;
    root.current
      ?.querySelector(".row--next")
      ?.scrollIntoView({ block: "center" });
  }, [nextId]);
  const oneTeam = Boolean(team);
  if (data.teams.length === 0)
    return (
      <>
        <PageHeading title="Games" />
        <Panel>
          <Empty>No games.</Empty>
        </Panel>
      </>
    );
  return (
    <>
      <PageHeading title="Games">
        <Button
          variant="primary"
          disabled={data.teams.length === 0}
          onClick={() => setAdding(true)}
        >
          Add game
        </Button>
      </PageHeading>
      <div className="game-filters">
        <SelectField
          label="Team"
          value={team}
          onValueChange={setTeam}
          empty="All teams"
          options={data.teams.map((item) => ({
            value: item.id,
            label: item.name,
            content: <TeamName team={item} />,
          }))}
          renderValue={(value) => {
            const picked = logo.get(value);
            return picked ? <TeamName team={picked} /> : <span>All teams</span>;
          }}
        />
        <SelectField
          label="Season"
          value={season}
          onValueChange={setSeason}
          empty="All seasons"
          options={data.seasons.map((item) => ({
            value: item.ref,
            label: item.name,
          }))}
        />
        <Segmented label="Show">
          <Button aria-pressed={upcoming} onClick={() => setShow("upcoming")}>
            Upcoming
          </Button>
          <Button aria-pressed={!upcoming} onClick={() => setShow("past")}>
            Past
          </Button>
        </Segmented>
        <Field label="Search">
          <input
            type="search"
            placeholder="Opponent or rink"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
      </div>
      <div className="stack" ref={root}>
        {months.length === 0 ? (
          <Panel>
            <Empty
              action={
                data.teams.length > 0 && (
                  <Button onClick={() => setAdding(true)}>Add game</Button>
                )
              }
            >
              No games.
            </Empty>
          </Panel>
        ) : (
          months.map(([month, games]) => (
            <Panel
              key={month}
              title={`${month} · ${plural(games.length, "game")}`}
            >
              <Table
                label={month}
                wide
                widths={
                  oneTeam
                    ? ["20%", "30%", "20%", "14%", "16%"]
                    : ["14%", "20%", "23%", "15%", "14%", "14%"]
                }
                headers={[
                  "When",
                  ...(oneTeam ? [] : ["Team"]),
                  "Opponent",
                  "Rink",
                  "Posts",
                  "Result",
                ]}
                numeric={[oneTeam ? 4 : 5]}
                rows={games.map((game) => ({
                  key: game.id,
                  className: [
                    game.id === nextId ? "row--next" : "",
                    calledOffKey(game.status) ? "row--cancelled" : "",
                  ]
                    .filter(Boolean)
                    .join(" "),
                  cells: [
                    <GameWhen
                      key="when"
                      game={game}
                      timeZone={data.timeZone}
                    />,
                    ...(oneTeam
                      ? []
                      : [
                          <span className="logo-name" key="team">
                            <TeamLogo
                              id={logo.get(game.team_id)?.logo_emoji_id}
                              size={20}
                            />
                            {names.get(game.team_id)}
                          </span>,
                        ]),
                    <Opponent
                      key="opponent"
                      game={game}
                      opponent={
                        game.opponent_team_id
                          ? logo.get(game.opponent_team_id)
                          : undefined
                      }
                    />,
                    placeWords(game.rink, game.locker_room),
                    !calledOffKey(game.status) && game.problem ? (
                      <StatusBadge
                        key="posts"
                        status={PROBLEMS[game.problem]}
                      />
                    ) : null,
                    <Outcome key="result" game={game} />,
                  ],
                }))}
              />
            </Panel>
          ))
        )}
      </div>
      {adding && (
        <AddGame
          data={data}
          guild={guild}
          initialTeam={team || data.teams[0]?.id || ""}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

function TeamName({ team }: { team: TeamRef }) {
  return (
    <span className="logo-name">
      <TeamLogo id={team.logo_emoji_id} size={20} />
      {team.name}
    </span>
  );
}

function GameWhen({ game, timeZone }: { game: Game; timeZone: string }) {
  const { guild } = useWorkspace();
  return (
    <Link
      className="game-when"
      to="/games/$gameId"
      params={{ gameId: game.id }}
      search={scopedSearch({}, guild)}
    >
      <span>{dayLabel(game.starts_at, timeZone)}</span>
      <span className="muted">{clock(game.starts_at, timeZone)}</span>
    </Link>
  );
}

export function Opponent({
  game,
  opponent,
}: {
  game: Pick<Game, "home" | "opponent" | "kind">;
  opponent?: TeamRef | null;
}) {
  const note = KIND_NOTE[game.kind];
  return (
    <span className="logo-name">
      {game.kind !== "practice" && (
        <span className="muted">{game.home === 0 ? "@" : "vs"}</span>
      )}
      {opponent && <TeamLogo id={opponent.logo_emoji_id} size={20} />}
      <span>{game.opponent || (note ?? "")}</span>
      {note && game.opponent && <span className="muted">{note}</span>}
    </span>
  );
}

function Outcome({ game }: { game: Game }) {
  const calledOff = calledOffKey(game.status);
  if (calledOff) return <StatusBadge status={calledOff} />;
  if (game.goals_for === null || game.goals_against === null) return null;
  return (
    <span className="result">
      <span>
        {game.result ?? ""} {game.goals_for}–{game.goals_against}
      </span>
      {game.result_source !== "league" && game.kind !== "scrimmage" && (
        <span className="muted">Unofficial</span>
      )}
    </span>
  );
}

const KINDS = [
  { value: "scrimmage", label: "Scrimmage" },
  { value: "practice", label: "Practice" },
  { value: "game", label: "Game" },
];

function AddGame({
  data,
  guild,
  initialTeam,
  onClose,
}: {
  data: View;
  guild: string;
  initialTeam: string;
  onClose: () => void;
}) {
  const write = useWrite(guild, data.csrf, "team");
  const [team, setTeam] = useState(initialTeam);
  const [kind, setKind] = useState("scrimmage");
  const [opponentTeam, setOpponentTeam] = useState("");
  const [pick, setPick] = useState("");
  const [time, setTime] = useState("");
  const error = write.error as ScheduleError;
  const abbreviations = pickOf(error);
  const others = data.teams.filter((item) => item.id !== team);
  const submit = (form: FormData, force = false) => {
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const minutes = text("minutes");
    write.mutate(
      {
        action: "game-add",
        teamId: team,
        kind,
        date: text("date"),
        time: text("time"),
        ...(pick && abbreviations ? { pick } : {}),
        ...(minutes ? { minutes: Number(minutes) } : {}),
        ...(kind === "practice"
          ? {}
          : opponentTeam
            ? { opponentTeamId: opponentTeam }
            : { opponent: text("opponent") }),
        rink: text("rink"),
        ...(force ? { force: true } : {}),
      },
      {
        onSuccess: () => {
          toast("Game added.");
          onClose();
        },
      },
    );
  };
  return (
    <Modal
      title="Add game"
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button
          type="submit"
          form="add-game"
          variant="primary"
          disabled={write.isPending}
        >
          Add game
        </Button>
      }
    >
      <Form
        id="add-game"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          submit(new FormData(event.currentTarget));
        }}
      >
        <SelectField
          label="Team"
          required
          value={team}
          onValueChange={(next) => {
            setTeam(next);
            if (next === opponentTeam) setOpponentTeam("");
          }}
          options={data.teams.map((item) => ({
            value: item.id,
            label: item.name,
            content: <TeamName team={item} />,
          }))}
          renderValue={(value) => {
            const picked = data.teams.find((item) => item.id === value);
            return picked ? <TeamName team={picked} /> : <span>Team</span>;
          }}
        />
        <Segmented label="Game type" hideLabel>
          {KINDS.map((item) => (
            <Button
              key={item.value}
              aria-pressed={kind === item.value}
              onClick={() => setKind(item.value)}
            >
              {item.label}
            </Button>
          ))}
        </Segmented>
        {kind !== "practice" && (
          <div className="form-grid form-grid--two">
            <SelectField
              label="Opponent"
              value={opponentTeam}
              onValueChange={setOpponentTeam}
              empty="Other team"
              options={others.map((item) => ({
                value: item.id,
                label: item.name,
                content: <TeamName team={item} />,
              }))}
              renderValue={(value) => {
                const picked = others.find((item) => item.id === value);
                return picked ? (
                  <TeamName team={picked} />
                ) : (
                  <span>Other team</span>
                );
              }}
            />
            {!opponentTeam && (
              <Field label="Team name">
                <input name="opponent" required maxLength={80} />
              </Field>
            )}
          </div>
        )}
        <div className="form-grid form-grid--two">
          <Field label="Date">
            <input name="date" type="date" required />
          </Field>
          <Field
            label="Time"
            suffix={zoneLabel(data.timeZone)}
            error={
              error?.field === "time" || error?.field === "pick"
                ? error.message
                : null
            }
          >
            <input
              name="time"
              type="time"
              required
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </Field>
          <Field label="Length" suffix="min">
            <input
              name="minutes"
              type="number"
              inputMode="numeric"
              min={15}
              max={240}
              placeholder="75"
            />
          </Field>
          <Field label="Rink">
            <input name="rink" maxLength={80} />
          </Field>
        </div>
        <ScheduleErrors
          error={error}
          time={time}
          pick={pick}
          setPick={setPick}
          pending={write.isPending}
          onForce={() => {
            const form = document.getElementById(
              "add-game",
            ) as HTMLFormElement | null;
            if (form) submit(new FormData(form), true);
          }}
        />
      </Form>
    </Modal>
  );
}

export type ScheduleError = (Error & { field?: string }) | null;
export const pickOf = (error: ScheduleError) =>
  /Pick (\S+) or (\S+?)\./.exec(error?.message ?? "");

/** What the server says about a time that is ambiguous, near a league game or otherwise refused. */
export function ScheduleErrors({
  error,
  pick,
  setPick,
  pending,
  onForce,
  time,
}: {
  time: string;
  error: ScheduleError;
  pick: string;
  setPick: (value: string) => void;
  pending: boolean;
  onForce: () => void;
}) {
  const names = pickOf(error);
  const choices = foldChoices(time, [names?.[1] ?? "", names?.[2] ?? ""]);
  return (
    <>
      {error?.field === "pick" && names && (
        <SelectField
          label="Time zone"
          required
          value={pick}
          onValueChange={setPick}
          options={choices}
          renderValue={(value) => (
            <span>
              {choices.find((choice) => choice.value === value)?.label ?? ""}
            </span>
          )}
        />
      )}
      {error?.field === "force" && (
        <Notice tone="warning">
          <span>{error.message}</span>
          <Button disabled={pending} onClick={onForce}>
            Add anyway
          </Button>
        </Notice>
      )}
      {error && !["time", "pick", "force"].includes(error.field ?? "") && (
        <Notice tone="error">{error.message}</Notice>
      )}
    </>
  );
}

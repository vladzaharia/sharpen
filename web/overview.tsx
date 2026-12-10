import { Temporal } from "@js-temporal/polyfill";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarDays, DoorOpen, MapPin, Shirt } from "lucide-react";
import { counted } from "../src/copy";
import { Crest, type CrestTeam, type Fact, FactsRow, GameHero } from "./brand";
import { HeadcountBar, motionClass, SegmentTime } from "./brand/data";
import { get, workspaceKey } from "./client";
import { Empty, Panel, Pending } from "./ui";
import { scopedSearch, useTeamOverview, useWorkspace } from "./workspace";

export type OverviewGame = {
  id: string;
  teamId: string;
  startsAt: number;
  date: string;
  time: string;
  opponent: string;
  rink: string;
  lockerRoom: string;
  jersey: "dark" | "light" | null;
  kind: string;
  counts: { in: number; maybe: number; out: number; noReply: number };
  lineup: "draft" | "published" | null;
  postFailed: boolean;
};
export type OverviewGames = {
  today: string;
  teams: { id: string; name: string; logo: string | null }[];
  games: OverviewGame[];
};
type Scope = ReturnType<typeof scopedSearch>;

/** A 24-hour "21:30" as the numerals and period of a game time. */
export function clock(time: string): { digits: string; period: "AM" | "PM" } {
  const [hours = 0, minutes = "00"] = time.split(":");
  const hour = Number(hours);
  return {
    digits: `${hour % 12 || 12}:${minutes}`,
    period: hour >= 12 ? "PM" : "AM",
  };
}

/** Tonight's games when there are any, else the next one, else none: the Overview follows the date. */
export function dayState(data: OverviewGames, team: string | null) {
  const games = data.games.filter(
    (game) =>
      !team || !data.teams.some((t) => t.id === team) || game.teamId === team,
  );
  const tonight = games.filter((game) => game.date === data.today);
  const focus = tonight.length ? tonight : games.slice(0, 1);
  return {
    games,
    focus,
    kind: tonight.length
      ? ("today" as const)
      : focus.length
        ? ("next" as const)
        : ("none" as const),
  };
}

const daysUntil = (today: string, date: string) =>
  Temporal.PlainDate.from(today).until(date, { largestUnit: "days" }).days;

export function whenLabel(game: OverviewGame, today: string) {
  const { digits, period } = clock(game.time);
  const day = Temporal.PlainDate.from(game.date).toLocaleString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const days = daysUntil(today, game.date);
  return `${day} · ${digits} ${period}${days === 1 ? " · tomorrow" : days > 1 ? ` · in ${days} days` : ""}`;
}

function facts(game: OverviewGame, when?: string): Fact[] {
  return [
    ...(when ? [{ icon: CalendarDays, text: when }] : []),
    ...(game.rink ? [{ icon: MapPin, text: game.rink }] : []),
    ...(game.lockerRoom
      ? [{ icon: DoorOpen, text: `Locker room ${game.lockerRoom}` }]
      : []),
    ...(game.jersey
      ? [
          {
            icon: Shirt,
            text: game.jersey === "dark" ? "Dark jersey" : "Light jersey",
          },
        ]
      : []),
  ];
}

export type Todo = {
  key: string;
  text: string;
  to: string;
  label: string;
  search?: Record<string, string>;
  params?: Record<string, string>;
};

/** One row per thing an admin can fix now. Each reads data the server already sent. */
export function todoRows(
  state: ReturnType<typeof dayState>,
  data: OverviewGames,
  extra: { lowRings: number; requests: number; likely: number },
): Todo[] {
  const name = (game: OverviewGame) =>
    `${data.teams.find((t) => t.id === game.teamId)?.name ?? ""} vs ${game.opponent}`;
  const game = (key: string, text: string, g: OverviewGame): Todo => ({
    key: `${key}:${g.id}`,
    text: `${text} · ${name(g)}`,
    to: "/games/$gameId",
    params: { gameId: g.id },
    label: "Open game",
  });
  return [
    ...state.focus.flatMap((g) =>
      g.counts.noReply > 0
        ? [
            game(
              "reply",
              `${counted(g.counts.noReply, "player")} with no reply`,
              g,
            ),
          ]
        : [],
    ),
    ...state.focus.flatMap((g) =>
      g.lineup === "published"
        ? []
        : [game("lineup", "No lineup published", g)],
    ),
    ...state.games.flatMap((g) =>
      g.postFailed ? [game("post", "Post failed", g)] : [],
    ),
    ...(extra.lowRings > 0
      ? [
          {
            key: "rings",
            text: `${counted(extra.lowRings, "ring")} running low`,
            to: "/hollows",
            label: "Hollows",
          },
        ]
      : []),
    ...(extra.requests > 0
      ? [
          {
            key: "requests",
            text: counted(extra.requests, "hollow request"),
            to: "/requests",
            label: "Requests",
          },
        ]
      : []),
    ...(extra.likely > 0
      ? [
          {
            key: "likely",
            text: counted(extra.likely, "likely suspension"),
            to: "/players",
            label: "Players",
            search: { status: "likely" },
          },
        ]
      : []),
  ];
}

function crestOf(
  data: OverviewGames,
  game: OverviewGame,
): [CrestTeam, CrestTeam] {
  const team = data.teams.find((t) => t.id === game.teamId);
  return [
    {
      name: team?.name ?? "",
      logoUrl: team?.logo ? `/team-logos/${team.logo}.png` : null,
    },
    { name: game.opponent },
  ];
}

function OpenGame({ game, scope }: { game: OverviewGame; scope: Scope }) {
  return (
    <Link
      className="button"
      to="/games/$gameId"
      params={{ gameId: game.id }}
      search={scope}
    >
      Open game
    </Link>
  );
}

function GameDay({
  data,
  game,
  scope,
}: {
  data: OverviewGames;
  game: OverviewGame;
  scope: Scope;
}) {
  const [left, right] = crestOf(data, game);
  const { digits, period } = clock(game.time);
  return (
    <Panel
      className={`overview-day ${motionClass.enter}`}
      actions={<OpenGame game={game} scope={scope} />}
    >
      <GameHero
        left={left}
        right={right}
        top={{ icon: CalendarDays, text: "Today" }}
      >
        <SegmentTime time={digits} period={period} />
      </GameHero>
      <FactsRow items={facts(game)} />
      <HeadcountBar counts={game.counts} roll />
    </Panel>
  );
}

function Tonight({
  data,
  games,
  scope,
}: {
  data: OverviewGames;
  games: OverviewGame[];
  scope: Scope;
}) {
  return (
    <Panel title="Today" className={motionClass.enter}>
      <ul className="overview-list">
        {games.map((game) => {
          const [left] = crestOf(data, game);
          const { digits, period } = clock(game.time);
          return (
            <li key={game.id}>
              <span className="overview-list__game">
                <Crest team={left} size={22} decorative />
                <strong>
                  {left.name} vs {game.opponent}
                </strong>
                <span className="muted">
                  {digits} {period}
                </span>
              </span>
              <FactsRow items={facts(game)} />
              <HeadcountBar counts={game.counts} roll />
              <OpenGame game={game} scope={scope} />
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function NextGame({
  data,
  game,
  scope,
}: {
  data: OverviewGames;
  game: OverviewGame;
  scope: Scope;
}) {
  const [left] = crestOf(data, game);
  return (
    <Panel className={`overview-next ${motionClass.enter}`}>
      <header className="panel-heading">
        <h2 className="overview-next__title">
          <Crest team={left} size={22} decorative />
          {left.name} vs {game.opponent}
        </h2>
        <OpenGame game={game} scope={scope} />
      </header>
      <FactsRow items={facts(game, whenLabel(game, data.today))} />
      <HeadcountBar counts={game.counts} roll />
    </Panel>
  );
}

/** The date-following part of the Overview: tonight, the next game or an empty day, then what to do. */
export function OverviewDay({
  data,
  team,
  scope,
  extra,
}: {
  data: OverviewGames;
  team: string | null;
  scope: Scope;
  extra: { lowRings: number; requests: number; likely: number };
}) {
  const state = dayState(data, team);
  const todo = todoRows(state, data, extra);
  return (
    <>
      {state.kind === "today" &&
        (state.focus.length === 1 && state.focus[0] ? (
          <GameDay data={data} game={state.focus[0]} scope={scope} />
        ) : (
          <Tonight data={data} games={state.focus} scope={scope} />
        ))}
      {state.kind === "next" && state.focus[0] && (
        <NextGame data={data} game={state.focus[0]} scope={scope} />
      )}
      {state.kind === "none" && (
        <Empty
          heading="Next game"
          action={
            <Link className="button" to="/games" search={scope}>
              Games
            </Link>
          }
        >
          No game scheduled.
        </Empty>
      )}
      {todo.length > 0 && (
        <Panel title="To do">
          <ul className="overview-todo">
            {todo.map((row) => (
              <li key={row.key}>
                <span>{row.text}</span>
                <Link
                  className="button"
                  to={row.to}
                  params={row.params}
                  search={{ ...scope, ...row.search }}
                >
                  {row.label}
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

/** Reads the games for managers and administrators while Teams is on; nothing otherwise. */
export function DateOverview(extra: {
  lowRings: number;
  requests: number;
  likely: number;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const overview = useTeamOverview(guild);
  const games = useQuery({
    queryKey: [...workspaceKey(guild), "overview-games"],
    queryFn: ({ signal }) =>
      get<OverviewGames>("/api/team/overview-games", { guild, signal }),
    enabled: !!overview.data?.manager && !!overview.data.games,
    retry: false,
  });
  if (games.isLoading) return <Pending page />;
  if (!games.data) return null;
  return (
    <OverviewDay
      data={games.data}
      team={new URLSearchParams(location.search).get("team")}
      scope={scopedSearch(search, guild)}
      extra={extra}
    />
  );
}

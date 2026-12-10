import { Temporal } from "@js-temporal/polyfill";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarDays, DoorOpen, MapPin, Shirt } from "lucide-react";
import { counted, POST_FAILED_LABEL } from "../src/copy";
import { Crest, type CrestTeam, type Fact, FactsRow, GameHero } from "./brand";
import { HeadcountBar, motionClass, SegmentTime } from "./brand/data";
import { ApiError, get, workspaceKey } from "./client";
import type { Search } from "./router";
import { Empty, Failure, Panel, Pending } from "./ui";
import {
  linkSearch,
  useTeamOverview,
  useTeamScope,
  useWorkspace,
} from "./workspace";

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
/** The search of a link from the Overview: the server, and the team in view where the page uses it. */
type LinkSearch = (to: string, values?: Search) => Search;

/** A 24-hour "21:30" as the numerals and period of a game time. */
export function clock(time: string): { digits: string; period: "AM" | "PM" } {
  const [hours = 0, minutes = "00"] = time.split(":");
  const hour = Number(hours);
  return {
    digits: `${hour % 12 || 12}:${minutes}`,
    period: hour >= 12 ? "PM" : "AM",
  };
}

/** Tonight's games when there are any, else the next one, else none: the Overview follows the date. `team` is the validated scope: 'all' or a team id. */
export function dayState(data: OverviewGames, team: string) {
  const games = data.games.filter(
    (game) => team === "all" || game.teamId === team,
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
  /** Absent when the page already offers the way in, as a game in the hero does. */
  action?: {
    to: string;
    label: string;
    search?: Record<string, string>;
    params?: Record<string, string>;
  };
};

/** One row per thing an admin can fix now, and one per game however many things are wrong with it. Each reads data the server already sent. */
export function todoRows(
  state: ReturnType<typeof dayState>,
  data: OverviewGames,
  extra: { lowRings: number; requests: number; likely: number },
): Todo[] {
  const name = (game: OverviewGame) =>
    `${data.teams.find((t) => t.id === game.teamId)?.name ?? ""} vs ${game.opponent}`;
  const reasons = (game: OverviewGame) => {
    const focus = state.focus.includes(game);
    return [
      ...(focus && game.counts.noReply > 0
        ? [`${counted(game.counts.noReply, "player")} with no reply`]
        : []),
      ...(focus && game.lineup !== "published" ? ["No lineup published"] : []),
      ...(game.postFailed ? [POST_FAILED_LABEL] : []),
    ];
  };
  return [
    ...state.games.flatMap((g) => {
      const why = reasons(g);
      if (!why.length) return [];
      return [
        {
          key: `game:${g.id}`,
          text: `${why.join(" · ")} · ${name(g)}`,
          action: state.focus.includes(g)
            ? undefined
            : {
                to: "/games/$gameId",
                params: { gameId: g.id },
                label: "Open game",
              },
        },
      ];
    }),
    ...(extra.lowRings > 0
      ? [
          {
            key: "rings",
            text: `${counted(extra.lowRings, "ring")} running low`,
            action: { to: "/hollows", label: "Hollows" },
          },
        ]
      : []),
    ...(extra.requests > 0
      ? [
          {
            key: "requests",
            text: counted(extra.requests, "hollow request"),
            action: { to: "/requests", label: "Requests" },
          },
        ]
      : []),
    ...(extra.likely > 0
      ? [
          {
            key: "likely",
            text: counted(extra.likely, "likely suspension"),
            action: {
              to: "/players",
              label: "Players",
              search: { status: "likely" },
            },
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

function OpenGame({ game, link }: { game: OverviewGame; link: LinkSearch }) {
  return (
    <Link
      className="button"
      to="/games/$gameId"
      params={{ gameId: game.id }}
      search={link("/games/$gameId")}
    >
      Open game
    </Link>
  );
}

function GameDay({
  data,
  game,
  link,
}: {
  data: OverviewGames;
  game: OverviewGame;
  link: LinkSearch;
}) {
  const [left, right] = crestOf(data, game);
  const { digits, period } = clock(game.time);
  return (
    <Panel className={`overview-day ${motionClass.enter}`}>
      <header className="panel-heading">
        <OpenGame game={game} link={link} />
      </header>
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
  link,
}: {
  data: OverviewGames;
  games: OverviewGame[];
  link: LinkSearch;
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
              <OpenGame game={game} link={link} />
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
  link,
}: {
  data: OverviewGames;
  game: OverviewGame;
  link: LinkSearch;
}) {
  const [left] = crestOf(data, game);
  return (
    <Panel className={`overview-next ${motionClass.enter}`}>
      <header className="panel-heading">
        <h2 className="overview-next__title">
          <Crest team={left} size={22} decorative />
          {left.name} vs {game.opponent}
        </h2>
        <OpenGame game={game} link={link} />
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
  link,
  extra,
}: {
  data: OverviewGames;
  team: string;
  link: LinkSearch;
  extra: { lowRings: number; requests: number; likely: number };
}) {
  const state = dayState(data, team);
  const todo = todoRows(state, data, extra);
  return (
    <>
      {state.kind === "today" &&
        (state.focus.length === 1 && state.focus[0] ? (
          <GameDay data={data} game={state.focus[0]} link={link} />
        ) : (
          <Tonight data={data} games={state.focus} link={link} />
        ))}
      {state.kind === "next" && state.focus[0] && (
        <NextGame data={data} game={state.focus[0]} link={link} />
      )}
      {state.kind === "none" && (
        <Empty
          heading="Next game"
          action={
            <Link className="button" to="/games" search={link("/games")}>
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
                {row.action && (
                  <Link
                    className="button"
                    to={row.action.to}
                    params={row.action.params}
                    search={link(row.action.to, row.action.search)}
                  >
                    {row.action.label}
                  </Link>
                )}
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
  const { ready, team } = useTeamScope();
  const overview = useTeamOverview(guild);
  const games = useQuery({
    queryKey: [...workspaceKey(guild), "overview-games"],
    queryFn: ({ signal }) =>
      get<OverviewGames>("/api/team/overview-games", { guild, signal }),
    enabled: ready && !!overview.data?.manager && !!overview.data.games,
    retry: false,
  });
  // Teams off or no Teams access is a refusal, not a failure: there is just no game list.
  const refused =
    overview.error instanceof ApiError && overview.error.status < 500;
  const error = (refused ? null : overview.error) ?? games.error;
  if (error)
    return (
      <Failure
        error={error}
        retry={() => {
          if (overview.error) void overview.refetch();
          if (games.error) void games.refetch();
        }}
      />
    );
  if (!ready || games.isLoading) return <Pending page />;
  if (!games.data) return null;
  return (
    <OverviewDay
      data={games.data}
      team={team}
      link={(to, values) => linkSearch(search, guild, to, team, values)}
      extra={extra}
    />
  );
}

import { Temporal } from "@js-temporal/polyfill";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Clock3,
  DoorOpen,
  MapPin,
  Shirt,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import {
  counted,
  lockerRoomName,
  matchupName,
  POST_FAILED_LABEL,
} from "../src/copy";
import { clock, gameDateTime } from "../src/core/game-clock";
import { sessionReview } from "../src/sharpening/work";
import { DEFAULT_TIMEZONE } from "../src/zones";
import {
  Crest,
  type CrestTeam,
  type Fact,
  FactsRow,
  GameHero,
  gameMatchup,
  HeadcountBar,
  SessionHero,
  useChangeMotion,
} from "./brand";
import { type Dashboard, get, workspaceKey } from "./client";
import { ListRow, RowList } from "./list";
import type { Search } from "./router";
import { sessionWhen } from "./session-clock";
import { Empty, PageHeading, StatusBadge } from "./ui";

export type OverviewGame = {
  id: string;
  teamId: string;
  startsAt: number;
  endsAt?: number;
  home?: boolean | null;
  date: string;
  time: string;
  opponent: string;
  opponentColor?: string | null;
  opponentLogo?: string | null;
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
  teams: { id: string; name: string; logo: string | null; color?: string }[];
  games: OverviewGame[];
};
/** The search of a link from the Overview: the server, and the team in view where the page uses it. */
type LinkSearch = (to: string, values?: Search) => Search;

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

export type Todo = {
  key: string;
  text: string;
  action: {
    to: string;
    search?: Record<string, string>;
    params?: Record<string, string>;
  };
};

/** One row per thing an admin can fix now, and one per game however many things are wrong with it. Each reads data the server already sent. */
export function todoRows(
  state: ReturnType<typeof dayState> | undefined,
  data: OverviewGames | undefined,
  extra: { lowRings: number; requests: number; likely: number },
): Todo[] {
  const name = (game: OverviewGame) =>
    matchupName(
      data?.teams.find((t) => t.id === game.teamId)?.name ?? "Team",
      game,
    );
  const reasons = (game: OverviewGame) => {
    const focus = state?.focus.includes(game);
    return [
      ...(focus && game.counts.noReply > 0
        ? [`${counted(game.counts.noReply, "player")} with no reply`]
        : []),
      ...(focus && game.lineup !== "published" ? ["No lineup published"] : []),
      ...(game.postFailed ? [POST_FAILED_LABEL] : []),
    ];
  };
  return [
    ...(state?.games ?? []).flatMap((g) => {
      const why = reasons(g);
      if (!why.length) return [];
      return [
        {
          key: `game:${g.id}`,
          // Match a task to its game whenever several teams play tonight.
          text:
            state?.focus.length === 1 && state.focus[0] === g
              ? why.join(" · ")
              : `${why.join(" · ")} · ${name(g)}`,
          action: {
            to: "/games/$gameId",
            params: { gameId: g.id },
          },
        },
      ];
    }),
    ...(extra.lowRings > 0
      ? [
          {
            key: "rings",
            text: `${counted(extra.lowRings, "ring")} running low`,
            action: { to: "/hollows" },
          },
        ]
      : []),
    ...(extra.requests > 0
      ? [
          {
            key: "requests",
            text: counted(extra.requests, "hollow request"),
            action: { to: "/requests" },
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
): [CrestTeam, CrestTeam | null] {
  const team = data.teams.find((t) => t.id === game.teamId);
  return [
    {
      name: team?.name ?? "Team",
      colour: team?.color,
      logoUrl: team?.logo ? `/team-logos/${team.logo}.png` : null,
    },
    game.kind === "practice"
      ? null
      : {
          name: game.opponent,
          logoUrl: game.opponentLogo,
          colour: game.opponentColor,
        },
  ];
}

/** The club schedule belongs to managers with Teams and the game list. */
export function useOverviewGames(guild: string, enabled: boolean) {
  return useQuery({
    queryKey: [...workspaceKey(guild), "overview-games"],
    queryFn: ({ signal }) =>
      get<OverviewGames>("/api/team/overview-games", { guild, signal }),
    enabled,
    retry: false,
  });
}

export function Metric({
  label,
  value,
}: {
  label: ReactElement;
  value: string | number;
}) {
  const ref = useChangeMotion<HTMLElement>(value, "count");
  return (
    <div className="metric">
      <dt>{label}</dt>
      <dd>
        <strong ref={ref}>{value}</strong>
        <ChevronRight size={16} aria-hidden />
      </dd>
    </div>
  );
}

type Session = Dashboard["sessions"][number];

function WorkHero({
  compact,
  actions,
  session,
  now,
  timeZone,
}: {
  session: Session;
  compact?: boolean;
  actions?: ReactNode;
  now: number;
  timeZone: string;
}) {
  const review = sessionReview({
    reservations: session.reservations.map((item) => ({
      ...item,
      number: item.player_number ?? "",
    })),
    walkups: session.unreservedWork ?? [],
  });
  const facts: Fact[] = [];
  if (session.capacity)
    facts.push({
      icon: CalendarDays,
      text: `${session.reservations.length} of ${session.capacity} booked`,
    });
  if (session.slotMinutes && !compact)
    facts.push({ icon: Clock3, text: `${session.slotMinutes} min slots` });
  return (
    <SessionHero
      compact={compact}
      actions={actions}
      heading="h2"
      title={session.description}
      when={sessionWhen(session, now, timeZone)}
      reviewed={review.reviewed}
      total={review.total}
      facts={facts}
    />
  );
}

function SessionLink({
  session,
  link,
  primary,
}: {
  session: Session;
  link: LinkSearch;
  primary?: boolean;
}) {
  return (
    <Link
      className={primary ? "button button--primary" : "button"}
      to="/events/$eventId"
      params={{ eventId: session.id }}
      search={link("/events/$eventId")}
    >
      Open session <ArrowRight size={17} aria-hidden />
    </Link>
  );
}

function OpenGame({
  game,
  link,
  primary,
}: {
  game: OverviewGame;
  link: LinkSearch;
  primary?: boolean;
}) {
  return (
    <Link
      className={primary ? "button button--primary" : "button"}
      to="/games/$gameId"
      params={{ gameId: game.id }}
      search={link("/games/$gameId")}
    >
      Open game <ArrowRight size={17} aria-hidden />
    </Link>
  );
}

function OtherGames({
  data,
  games,
  link,
  timeZone,
}: {
  data: OverviewGames;
  games: OverviewGame[];
  link: LinkSearch;
  timeZone: string;
}) {
  return (
    <section>
      <h2>Also today</h2>
      <ul className="overview-list">
        {games.map((game) => {
          const [left] = crestOf(data, game);
          const facts: Fact[] = [];
          if (game.rink) facts.push({ icon: MapPin, text: game.rink });
          if (game.lockerRoom)
            facts.push({
              icon: DoorOpen,
              text: lockerRoomName(game.lockerRoom),
            });
          if (game.jersey)
            facts.push({
              icon: Shirt,
              text: game.jersey === "dark" ? "Dark jersey" : "Light jersey",
            });
          return (
            <li key={game.id}>
              <header>
                <Crest team={left} size={22} decorative />
                <strong>{matchupName(left.name, game)}</strong>
                <span>{clock(game.startsAt, timeZone)}</span>
              </header>
              <FactsRow items={facts} />
              <HeadcountBar counts={game.counts} roll />
              <OpenGame game={game} link={link} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The most urgent game leads. Without one, staff can go straight into session work. */
export function OverviewDay({
  data,
  team,
  link,
  extra,
  timeZone = DEFAULT_TIMEZONE,
  now = Date.now() / 1000,
  control,
  session,
  metrics,
  children,
}: {
  data?: OverviewGames;
  team: string;
  link: LinkSearch;
  extra: { lowRings: number; requests: number; likely: number };
  timeZone?: string;
  now?: number;
  control?: ReactNode;
  session?: Session;
  metrics?: ReactNode;
  children?: ReactNode;
}) {
  const state = data && dayState(data, team);
  const tasks = todoRows(state, data, extra);
  const first = state?.focus[0];
  const others = state?.focus.slice(1) ?? [];
  const sides = first && data && crestOf(data, first);
  const days =
    first &&
    gameDateTime(now, timeZone)
      .toPlainDate()
      .until(Temporal.PlainDate.from(first.date)).days;
  const hero = first || session;
  const showSession = session && first;
  return (
    <>
      {hero && <h1 className="sr-only">Overview</h1>}
      {first && sides ? (
        <GameHero
          heading="h2"
          {...gameMatchup({
            team: sides[0],
            opponent: sides[1],
            home: first.home,
          })}
          endsAt={first.endsAt}
          startsAt={first.startsAt}
          timeZone={timeZone}
          now={now}
          rink={first.rink}
          lockerRoom={first.lockerRoom}
          jersey={first.jersey}
          facts={
            days && days > 1
              ? [{ icon: CalendarDays, text: `In ${days} days` }]
              : undefined
          }
        />
      ) : (
        session && <WorkHero session={session} now={now} timeZone={timeZone} />
      )}
      <div className="app-content overview">
        {hero ? (
          <div className="overview-lead">
            {control}
            {first && <HeadcountBar counts={first.counts} roll />}
            {first ? (
              <OpenGame game={first} link={link} primary />
            ) : (
              session && <SessionLink session={session} link={link} primary />
            )}
          </div>
        ) : (
          <PageHeading title="Overview">{control}</PageHeading>
        )}
        <div className="overview-columns">
          {(state?.kind === "none" || !!others.length || !!tasks.length) && (
            <div className="overview-agenda">
              {state?.kind === "none" && (
                <Empty
                  heading="Next game"
                  action={
                    <Link
                      className="button"
                      to="/games"
                      search={link("/games")}
                    >
                      Games
                    </Link>
                  }
                >
                  No game scheduled.
                </Empty>
              )}
              {tasks.length > 0 && (
                <section>
                  <h2>To do</h2>
                  <RowList label="To do" cells={{ last: true }}>
                    {tasks.map((row) => (
                      <ListRow
                        key={row.key}
                        className="list-row--wrap"
                        name={row.text}
                        open={
                          <Link
                            to={row.action.to}
                            params={row.action.params}
                            search={link(row.action.to, row.action.search)}
                          />
                        }
                      />
                    ))}
                  </RowList>
                </section>
              )}
              {data && !!others.length && (
                <OtherGames
                  data={data}
                  games={others}
                  timeZone={timeZone}
                  link={link}
                />
              )}
            </div>
          )}
          {(metrics || showSession) && (
            <div className="overview-summary">
              {showSession && (
                <div className="next-session">
                  <WorkHero
                    compact
                    session={session}
                    now={now}
                    timeZone={timeZone}
                    actions={
                      <div className="actions">
                        {session.capacity > 0 &&
                          session.reservations.length >= session.capacity && (
                            <StatusBadge status="full" />
                          )}
                        <SessionLink session={session} link={link} />
                      </div>
                    }
                  />
                </div>
              )}
              {metrics}
            </div>
          )}
        </div>
        {children}
      </div>
    </>
  );
}

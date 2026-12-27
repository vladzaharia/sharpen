import { Temporal } from "@js-temporal/polyfill";
import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Group, ListRow, RowList } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { GOING } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import {
  gameSheet,
  guideId,
  type RinkGuideId,
  rinkGuide,
  type RinkGuide as Venue,
} from "../../../src/core/rink-guides";
import type { GuideGame } from "../../rinks/guide";
import { RinkPages } from "../../rinks/pages";
import { eventVenue } from "../../rinks/place";
import type { Reader, RowFact } from "../../rinks/reader";
import { displayRoom } from "../../rinks/report";
import { useRinkNavigation } from "../../rinks/section";
import { RinkSide } from "../../rinks/side";
import { playerPaths } from "../../routes";
import type { SideProps } from "../../shell/area";
import { Missing } from "../../shell/missing";
import { Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarDay, calendarRange } from "../calendar/dates";
import { scheduleTypes } from "./ahead";
import {
  gameQuery,
  homeQuery,
  iceQuery,
  type PlayerGameRow,
  type PlayerIce,
  type PlayerMe,
  scheduleQuery,
} from "./api";
import { usePlayerIdentity } from "./app";
import { calledOff } from "./calendar-look";
import { roomContext } from "./game/room";
import { useReturn, useWaited } from "./next/opening";
import { crestOf, iso, numberOf } from "./next/parts";
import {
  dayWord,
  isPractice,
  nameOf,
  opponentOf,
  teamPaint,
  timeParts,
} from "./next/words";
import { gamesAhead } from "./places";
import { clock, dayNumber, useNow, weekday } from "./shared";

/** Something of the reader's at a rink with a guide. */
type Plan = {
  key: string;
  venue: Venue;
  sheet?: number;
  startsAt: number;
  zone: string;
  name: string;
  what: string;
  /** Opens it in the calendar. */
  open: { replyGame: string } | { replyEvent: string };
  game?: PlayerGameRow;
};

const iceOf = (venue: Venue, sheet?: number) =>
  sheet && venue.sheets.length > 1
    ? venue.sheets[sheet - 1]?.split(" · ")[0]
    : undefined;

/** How a game looks in the guide of its rink. */
export function gameLook(game: PlayerGameRow, now: number, me?: PlayerMe) {
  const day = dayWord(game.startsAt, now, game.timeZone);
  return {
    day,
    paint:
      day === "Tonight" || day === "Today"
        ? ("accent" as const)
        : teamPaint(
            isPractice(game) || game.guest
              ? game.teamColor
              : game.opponentColor,
          ),
    crest: crestOf(game),
    time: {
      ...timeParts(game.startsAt, game.timeZone),
      dateTime: iso(game.startsAt),
    },
    number: numberOf(game, me) ?? undefined,
  };
}

/** What the guides say to this player: where they play next, and what is on at each rink.
 * Null while it is not known yet. */
function useReader(): Reader | null {
  const scope = useWorkspace();
  const { guild } = scope;
  const { data: me } = usePlayerIdentity();
  const team = moduleOn(scope, "team");
  const icy = moduleOn(scope, "stick-puck");
  const types = scheduleTypes(scope);
  const now = useNow(scope.serverClock);
  const zone = me?.timeZone;
  const today = calendarDay(now, zone ?? "America/Los_Angeles");
  const { from, to } = calendarRange({}, today);
  const home = useQuery({ ...homeQuery(guild), enabled: team });
  const month = useQuery({
    ...scheduleQuery(guild, { from, to, types }),
    enabled: team,
  });
  const ice = useQuery({
    ...iceQuery(guild, {
      from: today,
      to: Temporal.PlainDate.from(today).add({ days: 6 }).toString(),
    }),
    enabled: icy,
  });

  const plans = useMemo(() => {
    const all = new Map<string, Plan>();
    const add = (plan: Omit<Plan, "venue">, rink: string) => {
      const venue = eventVenue({ rink });
      if (venue)
        all.set(plan.key, { ...plan, venue, sheet: gameSheet(venue, rink) });
    };
    const games = [
      ...gamesAhead(home.data),
      ...(month.data?.items ?? []).flatMap((item) =>
        item.type === "game" ? [item.game] : [],
      ),
    ];
    for (const game of games)
      if (
        game.endsAt > now &&
        game.state !== "final" &&
        !calledOff(game) &&
        game.mine?.status !== "out"
      )
        add(
          {
            key: `game-${game.id}`,
            startsAt: game.startsAt,
            zone: game.timeZone,
            name:
              isPractice(game) || game.guest
                ? nameOf(game)
                : `vs ${opponentOf(game)}`,
            what: isPractice(game) ? "Practice" : "Game",
            open: { replyGame: game.id },
            game,
          },
          game.rink ?? game.place,
        );
    for (const item of month.data?.items ?? [])
      if (
        item.type === "event" &&
        item.event.endsAt > now &&
        !item.event.cancelled
      )
        add(
          {
            key: `event-${item.event.id}`,
            startsAt: item.startsAt,
            zone: month.data?.timeZone ?? "America/Los_Angeles",
            name: item.event.title,
            what: "Event",
            open: { replyEvent: item.event.id },
          },
          item.event.place,
        );
    return [...all.values()].sort((a, b) => a.startsAt - b.startsAt);
  }, [home.data, month.data, now]);

  const waits = (read: typeof home | typeof month | typeof ice) =>
    read.isLoading && !read.failureCount;
  const waited = useWaited(true);
  const waiting = !waited && (waits(home) || waits(month));
  // What stands is not exchanged for a later answer: it is found once, when the page is drawn,
  // and again when the person comes back to it.
  const [held, hold] = useState<Plan[]>();
  if (!waiting && !held) hold(plans);
  useReturn(hold);
  const reading = icy && waits(ice);
  const sessions = ice.data?.sessions;
  const iceZone = ice.data?.iceTimeZone ?? ice.data?.timeZone;

  return useMemo(() => {
    if (!held) return null;
    const at = (seconds: number, there: string) => {
      const day = dayWord(seconds, now, there);
      return day === "Today" || day === "Tonight"
        ? clock(seconds, there)
        : `${weekday(seconds, there)} ${clock(seconds, there)}`;
    };
    const facts: Partial<Record<RinkGuideId, RowFact>> = {};
    const open = (sessions ?? [])
      .filter((one) => one.endsAt > now)
      .flatMap((one) => {
        const venue = eventVenue({
          rink: one.rinkName,
          surface: one.surface,
          rinkId: one.rinkId,
        });
        return venue ? [{ ...one, venue }] : [];
      })
      .sort((a, b) => a.startsAt - b.startsAt);
    for (const plan of held)
      facts[plan.venue.id] ??= {
        text: at(plan.startsAt, plan.zone),
        what: plan.what,
        own: true,
      };
    // Ice they said they are going to comes before ice that is only on.
    for (const one of [...open.filter(({ mine }) => mine), ...open])
      facts[one.venue.id] ??= {
        text: at(one.startsAt, iceZone ?? "America/Los_Angeles"),
        what: one.kindName,
        own: !!one.mine,
      };
    const game = held.find((plan) => plan.game);
    const asked = (row: PlayerGameRow) => gameLook(row, now, me);
    return {
      reading,
      facts,
      first: [...new Set(held.map(({ venue }) => venue.id))],
      next: game?.game && {
        rink: game.venue.id,
        ...asked(game.game),
        when: [asked(game.game).day, game.name].join(
          isPractice(game.game) ? ", " : " ",
        ),
      },
      gameAt(id, sheet) {
        const plan = held.find(
          (one) =>
            one.game && one.venue.id === id && (!sheet || one.sheet === sheet),
        );
        if (!plan?.game) return;
        const { day, ...look } = asked(plan.game);
        // The next game may have only the schedule's room: the guide marks it
        // the same, and it never stands in an address.
        const hero = home.data?.hero;
        const room = displayRoom({
          room: plan.game.room,
          scheduleRoom:
            !plan.game.guest && hero?.game.id === plan.game.id
              ? (hero.lockerRoom ?? undefined)
              : undefined,
        });
        return {
          ...look,
          title: plan.game.teamName,
          when: [day, iceOf(plan.venue, plan.sheet) ?? plan.venue.name].join(
            ", ",
          ),
          sheet: plan.sheet,
          room,
        } satisfies GuideGame;
      },
      own: (id) => (
        <Here
          plans={held.filter(({ venue }) => venue.id === id)}
          ice={
            icy
              ? {
                  reading,
                  zone: iceZone ?? "America/Los_Angeles",
                  rinkId: open.find(({ venue }) => venue.id === id)?.rinkId,
                  rows: open.filter(({ venue }) => venue.id === id),
                }
              : undefined
          }
        />
      ),
    };
  }, [held, sessions, iceZone, reading, icy, now, me, home.data]);
}

type Session = PlayerIce["sessions"][number];

/** The reader's plans at one rink and the ice that is on there. */
function Here({
  plans,
  ice,
}: {
  plans: Plan[];
  ice?: { reading: boolean; zone: string; rinkId?: string; rows: Session[] };
}) {
  const { guild } = useWorkspace();
  const day = (seconds: number, zone: string) =>
    `${weekday(seconds, zone)} ${dayNumber(seconds, zone)}`;
  return (
    <>
      {plans.length > 0 && (
        <Group name="Your games here">
          <RowList label="Your games here" cells={{ fact: true }}>
            {plans.slice(0, 3).map((plan) => (
              <ListRow
                key={plan.key}
                item={plan.key}
                name={plan.name}
                meta={[
                  day(plan.startsAt, plan.zone),
                  iceOf(plan.venue, plan.sheet),
                ]
                  .filter(Boolean)
                  .join(", ")}
                fact={clock(plan.startsAt, plan.zone)}
                open={
                  <Link
                    to={playerPaths.schedule}
                    search={(current) =>
                      scopedSearch(current, guild, {
                        day: calendarDay(plan.startsAt, plan.zone),
                        ...plan.open,
                      })
                    }
                  />
                }
              />
            ))}
          </RowList>
        </Group>
      )}
      {ice && (
        <Group
          name="Ice here"
          className="rinks-panels__ice"
          none={
            ice.reading || ice.rows.length
              ? undefined
              : "No ice in the next 7 days"
          }
          action={
            <Link
              className={buttonClass({ variant: "quiet" })}
              to={playerPaths.schedule}
              search={(current) =>
                scopedSearch(current, guild, {
                  mode: "all",
                  rinks: ice.rinkId,
                })
              }
            >
              Find ice
            </Link>
          }
        >
          {ice.rows.length > 0 && (
            <RowList label="Ice here" cells={{ fact: true }}>
              {ice.rows.slice(0, 3).map((one) => (
                <ListRow
                  key={one.key}
                  item={one.key}
                  name={one.kindName}
                  meta={[
                    day(one.startsAt, ice.zone),
                    one.surface,
                    one.mine && GOING,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  fact={clock(one.startsAt, ice.zone)}
                  open={
                    <Link
                      to={playerPaths.schedule}
                      search={(current) =>
                        scopedSearch(current, guild, {
                          day: calendarDay(one.startsAt, ice.zone),
                          view: "agenda",
                          mode: "all",
                          types: one.kind,
                          rinks: one.rinkId,
                          iceTime: one.key,
                        })
                      }
                    />
                  }
                />
              ))}
            </RowList>
          )}
        </Group>
      )}
    </>
  );
}

/** All rinks, and the guide of one. */
export function RinksPage() {
  const reader = useReader();
  const { guild } = useWorkspace();
  const { rink } = useParams({ strict: false }) as { rink?: string };
  const { pad } = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();
  const navigation = useRinkNavigation();
  const id = guideId(rink);
  const search = scopedSearch({}, guild, {});
  if (rink && (!id || !rinkGuide(id)))
    return (
      <Missing
        what="Rink"
        action={
          <Link
            className="er__btn"
            to={playerPaths.rinks}
            search={search}
            replace
          >
            All rinks
          </Link>
        }
      />
    );
  if (!reader) return <Pending page />;
  const place = (to?: RinkGuideId) =>
    to
      ? { to: playerPaths.rink, params: { rink: to }, search }
      : { to: playerPaths.rinks, search };
  return (
    <RinkPages
      id={id}
      pad={pad}
      reader={reader}
      browse={(next) => void navigate(place(next))}
      hrefOf={(next) => router.buildLocation(place(next)).publicHref}
      navigation={navigation}
    />
  );
}

/** The guide of one rink beside a page. The game that is open gives it its look and its room,
 * otherwise the reader's next one there does. */
export function RinkBeside({ rest, onClose }: SideProps) {
  const reader = useReader();
  const { guild, serverClock } = useWorkspace();
  const { data: me } = usePlayerIdentity();
  const now = useNow(serverClock);
  const { gameId } = useParams({ strict: false });
  const { replyGame } = useSearch({ strict: false });
  const [asked] = useState(gameId ?? replyGame);
  const read = useQuery({
    ...gameQuery(guild, asked ?? ""),
    enabled: !!asked,
  });
  const navigate = useNavigate();
  const game = read.data?.game.id === asked ? read.data : undefined;
  return (
    <RinkSide
      rest={rest}
      // Their own ice stands in the guide: it is drawn once, with it.
      waiting={
        !reader ||
        reader.reading ||
        (!game && read.isLoading && !read.failureCount)
      }
      reader={reader ?? undefined}
      match={
        game?.rink
          ? {
              rink: game.rink,
              title: game.game.teamName,
              context: roomContext(game),
              look: gameLook(game.game, now, me),
            }
          : undefined
      }
      onClose={onClose}
      onLarge={(rink, at) =>
        void navigate({
          to: playerPaths.rink,
          params: { rink },
          search: scopedSearch({}, guild, { ...at, side: undefined }),
        })
      }
    />
  );
}

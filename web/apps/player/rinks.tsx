import { useQuery } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Group, ListRow, RowList } from "../../../packages/ui/src";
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
import { playerPaths } from "../../routes";
import { buttonClass, Pending } from "../../ui";
import { usePageChange, usePageDetail } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarDay, calendarRange } from "../calendar/dates";
import { scheduleTypes } from "./ahead";
import {
  homeQuery,
  iceQuery,
  type PlayerGameRow,
  type PlayerIce,
  type PlayerMe,
  scheduleQuery,
} from "./api";
import { usePlayerIdentity } from "./app";
import { calledOff } from "./calendar-look";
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
  const zone = me?.timeZone ?? scope.server?.timeZone;
  const today = calendarDay(now, zone ?? "America/Los_Angeles");
  const { from, to } = calendarRange({}, today);
  const home = useQuery({ ...homeQuery(guild), enabled: team });
  const month = useQuery({
    ...scheduleQuery(guild, { from, to, types }),
    enabled: team,
  });
  const ice = useQuery({
    ...iceQuery(guild, { from: today, to: Temporal.PlainDate.from(today).add({ days: 6 }).toString() }),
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
  const waiting = waits(home) || waits(month);
  // What stands is not exchanged for a later answer: it is found once, when the page is drawn.
  const [held, hold] = useState<Plan[]>();
  if (!waiting && !held) hold(plans);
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
        const { room } = plan.game;
        return {
          ...look,
          title: plan.game.teamName,
          when: [day, iceOf(plan.venue, plan.sheet) ?? plan.venue.name].join(
            ", ",
          ),
          sheet: plan.sheet,
          room: room && displayRoom({ room }),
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
  }, [held, sessions, iceZone, reading, icy, now, me]);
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
            ice.reading || ice.rows.length ? undefined : "No ice in the next 7 days"
          }
          action={
            <Link
              className={buttonClass({ variant: "quiet", size: "small" })}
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
  const { pad, section, topic } = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();
  const change = usePageChange();
  const detail = usePageDetail("section", ["topic"]);
  const id = guideId(rink);
  if (rink && (!id || !rinkGuide(id)))
    return (
      <Navigate
        to={playerPaths.rinks}
        search={(current) => scopedSearch(current, guild, {})}
        replace
      />
    );
  if (!reader) return <Pending page />;
  const place = (to?: RinkGuideId) =>
    to
      ? {
          to: playerPaths.rink,
          params: { rink: to },
          search: scopedSearch({}, guild, {}),
        }
      : { to: playerPaths.rinks, search: scopedSearch({}, guild, {}) };
  return (
    <RinkPages
      id={id}
      pad={pad}
      reader={reader}
      browse={(next) => void navigate(place(next))}
      hrefOf={(next) => router.buildLocation(place(next)).publicHref}
      navigation={{
        section,
        topic,
        show: (next, about) => {
          if (next === "hockey" || next === "services")
            detail.open(next, { topic: about });
          else
            change({
              section: next === "map" ? undefined : next,
              topic: about,
            });
        },
        close: detail.close,
      }}
    />
  );
}

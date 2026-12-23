import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import {
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Pending as Loading, Stack } from "../../../packages/ui/src";
import { moduleOn } from "../../../src/core/module-registry";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { profileQuery } from "../../client";
import { roomRefresh } from "../../rinks/room";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { Styles } from "../../shell/styles";
import { Empty, Failure, focusAfterDialog, Pending } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarDay, calendarRange } from "../calendar/dates";
import { dayBlocks } from "../calendar/day";
import opened from "../calendar/day.css?url";
import {
  EventDay,
  eventLook,
  SharpeningDay,
  sharpeningLook,
} from "../calendar/event-sheet";
import { FindIcePage } from "../calendar/find-ice-page";
import { useCalendarIce } from "../calendar/ice";
import type {
  CalendarIce,
  CalendarItem,
  CalendarRange,
} from "../calendar/model";
import { Calendar } from "../calendar/schedule";
import strips from "../calendar/schedule.css?url";
import { calendarSearch } from "../calendar/search";
import { calendarFilters, calendarRows, cleared } from "../calendar/selection";
import { calendarIce } from "../device/ice-trips";
import { FindIceButton } from "../device/phone";
import { usePhone } from "../device/phone-state";
import { scheduleTypes } from "./ahead";
import { type Answers, AnswersContext, withWaiting } from "./answers";
import { type ScheduleItem, scheduleQuery } from "./api";
import { PlayerPage } from "./app";
import { CalendarGame } from "./calendar-game";
import { gameLook, inviteOver, wantsAnswer } from "./calendar-look";
import { ALL_TEAMS } from "./preferred-team";
import { clubSearch, GameClock, PlayerLoading } from "./shared";

const BagPage = lazy(() => import("../device/bag"));

function personalRows(
  items: ScheduleItem[],
  zone: string,
  now: number,
  ops: Answers["ops"],
  linked?: string,
) {
  const rows: CalendarItem[] = [];
  const other = (id?: string) =>
    items.flatMap((item) =>
      item.type === "game" && item.game.id === id ? [item.game] : [],
    )[0];
  for (const item of items) {
    const { startsAt } = item;
    if (item.type === "game") {
      const game = withWaiting(item.game, ops).row;
      const { guest } = game;
      // A guest's grant belongs to this invitation or accepted seat only. Its
      // own link still says that the invitation is over.
      if (guest) {
        if (now >= game.endsAt) continue;
        if (inviteOver(guest, now) && game.id !== linked) continue;
      }
      rows.push({
        key: `game-${game.id}`,
        kind: game.kind === "practice" ? "practice" : "game",
        startsAt,
        timeZone: game.timeZone,
        endsAt:
          game.state === "scheduled" || game.state === "started"
            ? game.endsAt
            : undefined,
        teamId: game.teamId,
        asks: wantsAnswer(game, now),
        look: gameLook(game, now),
        body: (
          <CalendarGame row={game} now={now} near={other(game.clashWith?.id)} />
        ),
      });
    } else if (item.type === "event") {
      const { event } = item;
      rows.push({
        key: `event-${event.id}`,
        kind: "event",
        startsAt,
        timeZone: event.timeZone ?? zone,
        teamId: event.teamId,
        endsAt: event.cancelled ? undefined : event.endsAt,
        asks:
          event.canAnswer &&
          !event.myAnswer &&
          !event.cancelled &&
          now < event.startsAt,
        look: eventLook(event, now),
        body: <EventDay event={event} now={now} timeZone={zone} />,
      });
    } else if (item.type === "sharpening") {
      rows.push({
        key: `sharpening-${item.sessionId}-${item.slot}`,
        kind: "sharpening",
        startsAt,
        look: sharpeningLook(item, now),
        body: <SharpeningDay slot={item} now={now} timeZone={zone} />,
      });
    }
  }
  return rows;
}

/** The first read uses the club's profile zone. If the device clock is off,
 * the server's receipt selects the right day before we pin the return URL. */
function StrideCalendar({ home }: { home: boolean }) {
  const scope = useWorkspace();
  const { guild } = scope;
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const profile = useQuery({ ...profileQuery(guild), enabled: false });
  const profileZone = profile.data?.timeZone ?? DEFAULT_TIMEZONE;
  const [today, setToday] = useState(() =>
    calendarDay(Math.floor(Date.now() / 1000), profileZone),
  );
  const range = calendarRange(home ? {} : search, today);
  const { from, to } = range;
  const sharpening = moduleOn(scope, "sharpening");
  const types = scheduleTypes(scope);
  const query = useQuery({
    ...scheduleQuery(guild, { from, to, types }),
    enabled: !!types,
    retry: false,
    refetchOnMount: "always",
    refetchInterval: ({ state }) => {
      const id = search.replyGame;
      if (!id || state.error) return false;
      const item = state.data?.items.find(
        (row) => row.type === "game" && row.game.id === id,
      );
      return item?.type === "game" && !item.game.guest
        ? roomRefresh(item.game.room)
        : false;
    },
  });
  const read =
    types &&
    !query.isError &&
    query.isFetchedAfterMount &&
    query.data?.guildId === guild
      ? query.data
      : undefined;
  const ice = useCalendarIce(guild, { from, to }, !home);
  const zone = read?.timeZone ?? ice.timeZone ?? profileZone;
  const clock = read?.serverClock ?? ice.serverClock;
  const { ops } = useContext(AnswersContext);
  const entries = read?.items ?? [];
  const deadlines = entries.flatMap((item) => {
    if (item.type === "game") {
      const guest = item.game.guest;
      return guest?.state === "asked"
        ? [item.game, { startsAt: guest.closesAt }]
        : [item.game];
    }
    if (item.type === "event") return [item.event];
    return [];
  });
  const now = useSessionClock(deadlines, zone, clock);
  const serverDay = calendarDay(Math.floor(now), zone);
  useLayoutEffect(() => {
    if (clock && today !== serverDay) setToday(serverDay);
  }, [today, serverDay, clock]);
  const items = personalRows(entries, zone, now, ops, search.replyGame);
  const teams = read?.teams ?? [];
  const filters = calendarFilters(search, { items, teams, ice, sharpening });
  const selected =
    !filters.types.length || filters.types.includes("team")
      ? filters.teams.length === 1
        ? teams.find((team) => team.id === filters.teams[0])
        : teams.length === 1
          ? teams[0]
          : undefined
      : undefined;
  const loading = !!types && !read && query.isFetching;
  const failed = !!types && (query.isError || query.isPaused);
  const notice = failed && (
    <Failure
      error={query.error ?? new Error("Plans unavailable offline.")}
      retry={() => void query.refetch()}
    />
  );
  const page = usePageDetail("preference");
  const phone = usePhone();
  const { agenda, snapshot } = phone ?? {};
  const finds = page.value?.split(".")[0] === "ice" && !phone?.unavailable;
  const found = useRef(finds);
  useEffect(() => {
    if (found.current && !finds)
      focusAfterDialog(() => document.querySelector("[data-find-ice]"));
    found.current = finds;
  }, [finds]);
  if (home)
    return (
      <PlayerPage
        title="Next"
        kind="bare"
        className="app-content"
        themeTeamId={null}
      >
        <PersonalAgenda
          {...{ guild, range, items, ice, sharpening, zone, now, notice }}
          busy={loading}
        />
      </PlayerPage>
    );
  return (
    <PlayerPage
      title="Calendar"
      sign="calendar"
      kind="bare"
      team={selected}
      teamPicker={
        teams.length > 1
          ? {
              current:
                selected ??
                (!filters.teams.length || filters.teams.length === teams.length
                  ? ALL_TEAMS
                  : undefined),
              choices: [ALL_TEAMS, ...teams],
              select: (id) => {
                const { types } = filters;
                const selection = calendarSearch(range, {
                  ...filters,
                  types:
                    types.length && !types.includes("team")
                      ? [...types, "team"]
                      : types,
                  teams: id === ALL_TEAMS.id ? [] : [id],
                });
                void navigate({
                  to: playerPaths.schedule,
                  search: scopedSearch(search, guild, selection),
                  replace: true,
                  resetScroll: false,
                });
              },
            }
          : undefined
      }
      teamLoading={loading}
      themeTeamId={selected?.id ?? null}
    >
      <GameClock value={clock}>
        {finds && phone && agenda && snapshot && agenda.guild === guild ? (
          <FindIcePage
            phone={phone}
            agenda={agenda}
            snapshot={snapshot}
            search={calendarIce(range.day, filters, ice)}
            plans={items}
          />
        ) : finds && phone?.failed ? (
          <Failure
            error={new Error("Couldn’t refresh your plans.")}
            retry={phone.refresh}
          />
        ) : finds && phone ? (
          <Loading />
        ) : (
          <Calendar
            publicIceGuide
            findsIce={ice.types.length > 0}
            actions={ice.types.length > 0 && <FindIceButton />}
            guild={guild}
            range={range}
            search={search}
            timeZone={zone}
            now={now}
            items={items}
            teams={teams}
            ice={ice}
            sharpening={sharpening}
            busy={loading || (!!clock && serverDay !== today)}
            unavailable={failed}
            notice={notice}
            onChange={(selection, _, replace) =>
              void navigate({
                to: playerPaths.schedule,
                search: (now: Search) =>
                  scopedSearch(search, guild, {
                    ...selection,
                    // Filling in the day of an address leaves what is open over it.
                    ...(replace && {
                      venue: search.venue,
                      pad: search.pad,
                      venuePage: search.venuePage,
                      venueTopic: search.venueTopic,
                      side: now.side,
                    }),
                  }),
                replace,
                // Filling in an address keeps what its entry says of the open plan.
                state: replace || undefined,
                resetScroll: false,
              })
            }
          />
        )}
      </GameClock>
    </PlayerPage>
  );
}

/** Use only the two personal feeds when Teams is unavailable. The Home
 * endpoint itself also reads game, roster and invitation tables. */
function PersonalAgenda({
  guild,
  range,
  items,
  ice,
  sharpening,
  zone,
  now,
  busy,
  notice,
}: {
  guild: string;
  range: CalendarRange;
  items: CalendarItem[];
  ice: CalendarIce;
  sharpening: boolean;
  zone: string;
  now: number;
  busy: boolean;
  notice: ReactNode;
}) {
  const { visible, window } = calendarRows(
    { items, ice, teams: [], sharpening },
    range,
    cleared("mine"),
    zone,
    now,
  );
  const [open, setOpen] = useState<string | null>(null);
  const more = useRef<HTMLAnchorElement>(null);
  const focused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement === document.body)
      return focusAfterDialog(() => more.current);
  });
  const iceError =
    typeof ice.unavailable === "function"
      ? ice.unavailable(window)
      : ice.unavailable;
  return (
    <div className="player-home__side">
      <Styles href={strips} />
      <Styles href={opened} />
      <section className="player-home__stream">
        <div className="player-stream-heading">
          <h2>Coming up</h2>
          <Link
            ref={more}
            className="button button--quiet player-more-link"
            to={playerPaths.schedule}
            search={clubSearch(guild)}
          >
            Calendar <ChevronRight size={17} aria-hidden />
          </Link>
        </div>
        {notice}
        {typeof ice.notice === "function" ? ice.notice(window) : ice.notice}
        {visible.length > 0 ? (
          <div
            onFocusCapture={(event) => {
              if (event.currentTarget.contains(event.target))
                focused.current = event.target;
            }}
          >
            <Stack label="Coming up" open={open} onOpen={setOpen} shuts>
              {dayBlocks(visible, zone, range.today, open)}
            </Stack>
          </div>
        ) : busy || ice.busy ? (
          <PlayerLoading rows={3} hero={false} />
        ) : (
          !notice &&
          !iceError && (
            <Empty
              action={
                ice.types.length ? (
                  <Link
                    className="button"
                    to={playerPaths.schedule}
                    search={(current) =>
                      scopedSearch(current, guild, { mode: "all" })
                    }
                  >
                    All events
                  </Link>
                ) : null
              }
            >
              No plans this week.
            </Empty>
          )
        )}
      </section>
    </div>
  );
}
export function PersonalHome() {
  return <StrideCalendar home />;
}
export function SchedulePage() {
  const { kit } = useSearch({ strict: false });
  if (kit === "bag" || kit === "rink")
    return (
      <Suspense fallback={<Pending page />}>
        <BagPage key={kit} kind={kit} />
      </Suspense>
    );
  return <StrideCalendar home={false} />;
}

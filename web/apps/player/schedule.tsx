import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { moduleOn } from "../../../src/core/module-registry";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { profileQuery } from "../../client";
import { roomRefresh } from "../../rinks/room";
import { playerPaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { Empty, Failure, focusAfterDialog } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { Calendar } from "../calendar/calendar";
import { calendarDay, calendarRange } from "../calendar/dates";
import { useCalendarIce } from "../calendar/ice";
import type {
  CalendarIce,
  CalendarItem,
  CalendarRange,
} from "../calendar/model";
import { CalendarEntry, CalendarRow } from "../calendar/row";
import { calendarSearch } from "../calendar/search";
import { calendarFilters, calendarRows, cleared } from "../calendar/selection";
import { CalendarStyles } from "../calendar/styles";
import { calendarIce } from "../device/ice-trips";
import { Kit } from "../device/kit";
import { FindIceButton } from "../device/phone";
import { scheduleTypes } from "./ahead";
import { type ScheduleItem, scheduleQuery } from "./api";
import { PlayerPage } from "./app";
import { CalendarGame, gameMarker } from "./calendar-game";
import { ALL_TEAMS } from "./quick-settings";
import { GameClock, PlayerLoading, playerSearch, TeamEventRow } from "./shared";

function personalRows(
  items: ScheduleItem[],
  zone: string,
  now: number,
  guild: string,
  csrf: string,
) {
  const rows: CalendarItem[] = [];
  for (const item of items) {
    const { startsAt } = item;
    if (item.type === "game") {
      const { game } = item;
      const { guest } = game;
      // A guest's grant belongs to this invitation or accepted seat only.
      if (
        guest &&
        (guest.state === "closed" ||
          now >= game.endsAt ||
          (guest.state === "asked" && now >= guest.closesAt))
      )
        continue;
      rows.push({
        key: `game-${game.id}`,
        kind: game.kind === "practice" ? "practice" : "game",
        startsAt,
        endsAt:
          game.state === "scheduled" || game.state === "started"
            ? game.endsAt
            : undefined,
        teamId: game.teamId,
        marker: gameMarker(game),
        row: <CalendarGame row={game} now={now} csrf={csrf} />,
      });
    } else if (item.type === "event") {
      const { event } = item;
      rows.push({
        key: `event-${event.id}`,
        kind: "event",
        startsAt,
        teamId: event.teamId,
        endsAt: event.cancelled ? undefined : event.endsAt,
        row: (
          <TeamEventRow
            event={event}
            timeZone={zone}
            now={now}
            origin="schedule"
          />
        ),
      });
    } else if (item.type === "sharpening") {
      rows.push({
        key: `sharpening-${item.sessionId}-${item.slot}`,
        kind: "sharpening",
        startsAt,
        row: (
          <CalendarRow
            startsAt={startsAt}
            timeZone={zone}
            title="Sharpening"
            place={`Slot ${item.slot} · ${item.hollow}`}
            action={
              <Link
                className="button"
                to={playerPaths.sharpening}
                search={playerSearch(guild)}
              >
                Details
              </Link>
            }
          >
            {item.description}
          </CalendarRow>
        ),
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
  const items = personalRows(entries, zone, now, guild, read?.csrf ?? "");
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
      <CalendarStyles />
      <GameClock value={clock}>
        <Calendar
          publicIceGuide
          actions={
            ice.types.length > 0 && (
              <FindIceButton search={calendarIce(range.day, filters, ice)} />
            )
          }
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
              search: scopedSearch(search, guild, {
                ...selection,
                // Filling in the day of an address leaves the rink guide over it open.
                ...(replace && {
                  venue: search.venue,
                  pad: search.pad,
                  venuePage: search.venuePage,
                  venueTopic: search.venueTopic,
                }),
              }),
              replace,
              resetScroll: false,
            })
          }
        />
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
      <section className="player-home__stream">
        <div className="player-stream-heading">
          <h2>Coming up</h2>
          <Link
            ref={more}
            className="button button--quiet player-more-link"
            to={playerPaths.schedule}
            search={playerSearch(guild)}
          >
            Calendar <ChevronRight size={17} aria-hidden />
          </Link>
        </div>
        {notice}
        {typeof ice.notice === "function" ? ice.notice(window) : ice.notice}
        {visible.length > 0 ? (
          <ul
            className="calendar-list"
            aria-label="Coming up"
            onFocusCapture={(event) => {
              if (event.currentTarget.contains(event.target))
                focused.current = event.target;
            }}
          >
            {visible.map(({ item, day }) => (
              <CalendarEntry
                key={item.key}
                value={{ key: item.key, day, today: range.today }}
              >
                {item.row}
              </CalendarEntry>
            ))}
          </ul>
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
      <PlayerPage
        title={kit === "bag" ? "Pack my bag" : "At the rink"}
        sign={kit}
      >
        <Kit kind={kit} />
      </PlayerPage>
    );
  return <StrideCalendar home={false} />;
}

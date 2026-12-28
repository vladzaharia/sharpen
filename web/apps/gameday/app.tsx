import { useQuery } from "@tanstack/react-query";
import {
  Outlet,
  useLocation,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { clock, daysAway } from "../../../src/core/game-clock";
import { levelOf } from "../../../src/shell/level";
import { Crest, type CrestTeam, clubCrest } from "../../brand";
import { ApiError, appsQuery, embedded } from "../../client";
import type { Search } from "../../router";
import { serverNowMs } from "../../server-clock";
import { useBlockedCount } from "../../shell/account/block";
import { RallyAccount } from "../../shell/account/rally";
import { useTourTeam } from "../../tour/context";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AppFrame, PageTells, usePageFacts } from "../frame";
import { noticesSide } from "./alerts-sheet";
import { calendarLink } from "./calendar-search";
import { useHome, useToday } from "./data";
import { dayWord, titleOf } from "./day/words";
import { useFound } from "./found";
import { goalieMissing } from "./jobs";
import type { Today } from "./ops";
import {
  type RallySnapshot,
  rallyBar,
  rallyPlaces,
  standingTeam,
  teamGame,
} from "./places";
import { rallySides } from "./sides";
import { RallyTells, type RallyTold } from "./tells";

/** Everything of Rally stands in this one frame, which stays from page to page. */
export function RallyFrame() {
  const { guild, server } = useWorkspace();
  const router = useRouter();
  const current = useSearch({ strict: false });
  const { view, gameId } = useParams({ strict: false });
  const pathname = useLocation({ select: (location) => location.pathname });
  const { facts, tell } = usePageFacts();
  const [told, setTold] = useState<RallyTold>({});
  const [add] = useState(
    () => (next: Partial<RallyTold>) =>
      setTold((known) => ({ ...known, ...next })),
  );
  const team = facts.team as
    | (Today["teams"][number] & { guildId: string })
    | undefined;
  const last = useRef<typeof team>(undefined);
  const loading = !!facts.teamLoading;
  // A disabled query can still hold the roster from before a game refusal. Only a game asks here;
  // the other pages read the list themselves.
  const list = useToday(guild, Boolean(gameId && (team || last.current)));
  const roster = !gameId || team ? list.data : undefined;
  const apps = useQuery({ ...appsQuery(), enabled: false });
  const identity =
    apps.data && !embedded
      ? apps.data.apps
          .find((app) => app.id === "player")
          ?.servers.find((item) => item.guildId === guild)?.identity
      : undefined;

  const known = standingTeam(last.current, {
    guild,
    team,
    teams: list.data?.teams,
    refused:
      list.error instanceof ApiError && [401, 403].includes(list.error.status),
  });
  last.current = known;
  // A page between two reads tells no team; a running tour keeps the standing one.
  useTourTeam(known?.id);
  const day = known ? list.data : undefined;

  // Discord's own parameters stay with every link inside its window.
  const kept = JSON.stringify(
    scopedSearch(current, guild, { team: known?.id }),
  );
  const link = useMemo(() => {
    const own = JSON.parse(kept) as Search;
    return (path: string, values: Search = {}) =>
      path + router.options.stringifySearch({ ...own, ...values });
  }, [kept, router]);
  const calendar = JSON.stringify(
    view === "calendar" || current.origin === "schedule"
      ? calendarLink(current, guild, known?.id).search
      : {},
  );
  const now = serverNowMs(day?.serverClock) / 1000;
  const { roll } = told;
  // The menu counts the same on every page, so the frame reads Home itself.
  const home = useHome(guild, known?.id).data;
  // Next, Lineup and Wrap-up speak of one game: the one Next opens on, while there is one.
  const next = home?.today ?? teamGame(day?.games, known?.id);
  const players = home?.players;
  const subs = home?.subs;
  const week = home?.weekGames;
  const record = home?.record;
  const standing = (home?.today ?? home?.upcoming[0])?.standing;
  const allDuties = standing?.duties;
  const openDuties = standing?.openDuties;
  const zone = day?.timeZone;
  const announced = zone
    ? next?.announcements?.filter(
        ({ createdAt }) => daysAway(createdAt, now, zone) === 0,
      ).length
    : undefined;
  const events =
    told.events?.team === known?.id ? told.events?.coming : undefined;
  const suspended =
    told.suspended?.team === known?.id ? told.suspended?.count : undefined;
  // The text stays the same between two reads of the same facts, so the places do too.
  const game =
    day &&
    next &&
    JSON.stringify({
      id: next.id,
      name: next.opponent ? String(next.opponent) : titleOf(next),
      when: `${dayWord(next.startsAt, now, day.timeZone)} ${clock(next.startsAt, day.timeZone)}`,
      opponent: !!next.opponent,
      practice: next.kind === "practice",
      // Whoever stands on the page keeps its entry: Home may still say it is off.
      lineup:
        next.lineupEnabled !== false ||
        (gameId === next.id && current.tab === "lineup"),
      openGoal: next.startsAt > now && goalieMissing(next),
      roll:
        roll?.game === next.id && roll.total
          ? { here: roll.here, late: roll.late, total: roll.total }
          : undefined,
    } satisfies RallySnapshot["game"]);
  const crest =
    next?.opponent &&
    JSON.stringify(
      clubCrest({
        name: String(next.opponent),
        logo: next.opponentLogo,
        color: next.opponentColor,
      }),
    );
  const nextId = next?.id;
  const crests = useMemo(
    () =>
      new Map<string, CrestTeam>(
        nextId && crest ? [[nextId, JSON.parse(crest)]] : [],
      ),
    [nextId, crest],
  );
  const coaching = known?.coaching !== false;
  // A read that failed or found no team has no level to wait for: its place is Training.
  const none = list.isError || list.data?.teams.length === 0;
  const level = levelOf(known) ?? (none ? "basic" : undefined);
  const blocked = useBlockedCount(guild);
  const entries = useMemo(
    () =>
      rallyPlaces(
        {
          link,
          team: known?.id,
          coaching,
          counts:
            players === undefined || subs === undefined || week === undefined
              ? undefined
              : { players, subs, week },
          record,
          duties:
            allDuties === undefined || openDuties === undefined
              ? undefined
              : { all: allDuties, open: openDuties },
          announced,
          events,
          suspended,
          blocked,
          calendar: JSON.parse(calendar) as Search,
          game: game ? JSON.parse(game) : undefined,
        },
        level,
      ),
    [
      link,
      known?.id,
      coaching,
      players,
      subs,
      week,
      record,
      allDuties,
      openDuties,
      announced,
      events,
      suspended,
      blocked,
      calendar,
      game,
      level,
    ],
  );
  const [sought, setSought] = useState(false);
  const seek = useCallback(() => setSought(true), []);
  const answers = useFound(guild, known?.id, home, link, sought);
  // Every page reads the day, some a moment after the frame. Without a signal nothing comes.
  const reading = !list.data && !list.isError && list.fetchStatus !== "paused";
  // A player has no third place to wait for.
  const levelToCome = coaching && !levelOf(known);
  const bar = useMemo(
    () =>
      rallyBar(
        link("/apps/gameday"),
        entries,
        reading,
        levelToCome ? link("/apps/gameday/team/hone") : undefined,
      ),
    [link, entries, reading, levelToCome],
  );
  const named = loading
    ? undefined
    : (team ?? (server && { name: server.name, logo: server.icon }));
  return (
    <AppFrame
      app="gameday"
      // The notices are the page's own, and only the home page and a game's have them.
      sides={view ? rallySides : { ...rallySides, ...noticesSide(pathname) }}
      level={level}
      entries={entries}
      answers={answers}
      onSeek={seek}
      bar={bar}
      teams={crests}
      jobs={told.todo?.team === known?.id ? told.todo?.jobs : undefined}
      notices={
        told.alerts && {
          count: told.alerts.count,
          onPress: told.alerts.open,
          "data-tour": "gd-alerts",
        }
      }
      viewer={{ name: identity?.name, number: identity?.number }}
      where={
        named && {
          name: named.name,
          sign: <Crest team={clubCrest(named)} size={28} decorative />,
        }
      }
      // A roster that cannot be read leaves the app its own color.
      themeTeams={
        !loading && roster?.guildId === guild
          ? roster.teams
          : list.isError
            ? []
            : undefined
      }
      themeTeamId={
        facts.themeTeamId === undefined ? (team?.id ?? null) : facts.themeTeamId
      }
      account={
        <RallyAccount
          team={team}
          today={roster}
          loading={loading || list.isLoading}
          refused={!!gameId && !team}
          onRetry={list.isError ? () => void list.refetch() : undefined}
        />
      }
    >
      <PageTells value={tell}>
        <RallyTells value={add}>
          <Outlet />
        </RallyTells>
      </PageTells>
    </AppFrame>
  );
}

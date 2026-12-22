import { useQuery } from "@tanstack/react-query";
import {
  Outlet,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { levelOf } from "../../../src/shell/level";
import { Crest, type CrestTeam, clubCrest } from "../../brand";
import { ApiError, appsQuery, embedded } from "../../client";
import type { Search } from "../../router";
import { serverNowMs } from "../../server-clock";
import { useTourTeam } from "../../tour/context";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AppFrame, PageTells, usePageFacts } from "../frame";
import { calendarLink } from "./calendar-search";
import { useToday } from "./data";
import { dayWord, timeParts, titleOf } from "./day/words";
import { goalieMissing } from "./jobs";
import type { Today } from "./ops";
import {
  type RallySnapshot,
  rallyBar,
  rallyPlaces,
  standingTeam,
} from "./places";
import { RallyAccount } from "./team";
import { RallyTells, type RallyTold } from "./tells";

/** Everything of Rally stands in this one frame, which stays from page to page. */
export function RallyFrame() {
  const { guild, server } = useWorkspace();
  const router = useRouter();
  const current = useSearch({ strict: false });
  const { view, gameId } = useParams({ strict: false });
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
  useTourTeam(team?.id);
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
  const next = day?.games
    .filter(
      (game) =>
        game.teamId === known?.id &&
        game.status === "scheduled" &&
        game.startsAt >= now,
    )
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  const { counts, roll } = told;
  // The text stays the same between two reads of the same facts, so the places do too.
  const game =
    day &&
    next &&
    JSON.stringify({
      id: next.id,
      name: next.opponent ? String(next.opponent) : titleOf(next),
      when: `${dayWord(next.startsAt, now, day.timeZone)} ${timeParts(next.startsAt, day.timeZone).time}`,
      opponent: !!next.opponent,
      lineup: next.lineupEnabled !== false,
      openGoal: goalieMissing(next),
      roll:
        roll?.game === next.id && roll.total
          ? { here: roll.here, total: roll.total }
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
  const level = levelOf(known);
  const entries = useMemo(
    () =>
      rallyPlaces(
        {
          link,
          team: known?.id,
          coaching,
          counts,
          calendar: JSON.parse(calendar) as Search,
          game: game ? JSON.parse(game) : undefined,
        },
        level,
      ),
    [link, known?.id, coaching, counts, calendar, game, level],
  );
  const bar = useMemo(
    () => rallyBar(link("/apps/gameday"), entries),
    [link, entries],
  );
  const named = loading
    ? undefined
    : (team ?? (server && { name: server.name, logo: server.icon }));
  return (
    <AppFrame
      app="gameday"
      level={level}
      entries={entries}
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
          // Under a team stands its club, unless both have one name.
          detail: team && team.name !== server?.name ? server?.name : undefined,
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

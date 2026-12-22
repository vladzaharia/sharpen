import { useQuery } from "@tanstack/react-query";
import {
  Outlet,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { levelOf } from "../../../src/shell/level";
import { Crest, clubCrest } from "../../brand";
import { appsQuery, embedded } from "../../client";
import type { Search } from "../../router";
import { serverNowMs } from "../../server-clock";
import { RallyAccount } from "../../shell/account/rally";
import { useTourTeam } from "../../tour/context";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AppFrame, PageTells, usePageFacts } from "../frame";
import { calendarLink } from "./calendar-search";
import { useToday } from "./data";
import type { Today } from "./ops";
import { rallyBar, rallyPlaces } from "./places";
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
  const team = facts.team as Today["teams"][number] | undefined;
  const loading = !!facts.teamLoading;
  useTourTeam(team?.id);
  // A disabled query can still hold the roster from before a game refusal. Only a game asks here;
  // the other pages read the list themselves.
  const list = useToday(guild, Boolean(gameId && team));
  const roster = !gameId || team ? list.data : undefined;
  const apps = useQuery({ ...appsQuery(), enabled: false });
  const identity =
    apps.data && !embedded
      ? apps.data.apps
          .find((app) => app.id === "player")
          ?.servers.find((item) => item.guildId === guild)?.identity
      : undefined;

  // Discord's own parameters stay with every link inside its window.
  const kept = JSON.stringify(scopedSearch(current, guild, { team: team?.id }));
  const link = useMemo(() => {
    const own = JSON.parse(kept) as Search;
    return (path: string, values: Search = {}) =>
      path + router.options.stringifySearch({ ...own, ...values });
  }, [kept, router]);
  const calendar = JSON.stringify(
    view === "calendar" || current.origin === "schedule"
      ? calendarLink(current, guild, team?.id).search
      : {},
  );
  const now = serverNowMs(roster?.serverClock) / 1000;
  const next = roster?.games
    .filter(
      (game) =>
        game.teamId === team?.id &&
        game.status === "scheduled" &&
        game.startsAt >= now,
    )
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  const lineup = next && next.lineupEnabled !== false ? next : undefined;
  const lineupId = lineup?.id;
  const when =
    lineup &&
    new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      day: "numeric",
      timeZone: roster?.timeZone,
    }).format(lineup.startsAt * 1000);
  const coaching = team?.coaching !== false;
  const level = levelOf(team);
  const { counts } = told;
  const entries = useMemo(
    () =>
      rallyPlaces(
        {
          link,
          team: team?.id,
          coaching,
          counts,
          calendar: JSON.parse(calendar) as Search,
          lineup: lineupId ? { gameId: lineupId, when: when ?? "" } : undefined,
        },
        level,
      ),
    [link, team?.id, coaching, counts, calendar, lineupId, when, level],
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
      teams={new Map()}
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

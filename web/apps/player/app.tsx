import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  Ban,
  BookOpen,
  CalendarDays,
  Goal,
  IceSkate,
  MapPin,
  Package,
  Settings,
} from "lucide-react";
import {
  type ComponentProps,
  lazy,
  type ReactElement,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { OPPONENT_FALLBACK, POSITION_NAMES } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { clock } from "../../../src/core/game-clock";
import { moduleOn } from "../../../src/core/module-registry";
import { levelOf } from "../../../src/shell/level";
import { Crest, clubCrest } from "../../brand";
import { appsQuery, profileQuery } from "../../client";
import { appWindow } from "../../hosts";
import { useFill } from "../../offline/fill";
import { figureOf, inGoal, lineOf } from "../../parts/season/log";
import { accessRefused } from "../../query-client";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { serverNowMs } from "../../server-clock";
import { useBlockedCount } from "../../shell/account/block";
import { PlayerAccount } from "../../shell/account/stride";
import { useSide } from "../../shell/area";
import { AppMark } from "../../shell/header";
import { useTourPlan } from "../../tour/context";
import { Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { readerZone } from "../calendar/dates";
import { installed } from "../device/bridge";
import { usePhone } from "../device/phone-state";
import { AppFrame, OldPage, PageTells, usePageFacts } from "../frame";
import { HoneStyles } from "../hone/styles";
import type { GameBack } from "../shell";
import { playerPlan } from "./ahead";
import { AnswersContext, useAnswers } from "./answers";
import { HeldAnswers } from "./answers-held";
import { homeQuery, meQuery, type PlayerMe, savedHeaderQuery } from "./api";
import { alreadyRead } from "./found";
import { headerOf } from "./header";
import { PlayerIdentity, usePlayerIdentity } from "./identity";
import { strideJobs } from "./jobs";
import { useJobsRead, useKept } from "./next/data";
import { dayWord } from "./next/words";
import { strideFacts } from "./notices";
import { useNoticeCount } from "./notices-sheet";
import { crestsOf, gamesAhead, strideBar, stridePlaces } from "./places";
import styles from "./player.css?url";
import { usePreferredTeam } from "./preferred-team";
import { dateShort, opponentTeam } from "./shared";
import { keepBag, strideSides } from "./sides";

const TripPage = lazy(() => import("../device/trip"));

export { usePlayerIdentity };

function registrationPlan(me?: PlayerMe) {
  if (!me) return { steps: [] };
  if (me.registered) {
    const pending = me.leagueSuggestions.find(
      (suggestion) => suggestion.claimed,
    );
    return me.personId && me.leagueSuggestions.length
      ? {
          subject: JSON.stringify([
            me.personId,
            pending?.target ?? me.leagueSuggestions.map((s) => s.target),
          ]),
          steps: [pending ? "player-claim-pending" : "player-claim"],
        }
      : { steps: [] };
  }
  const teams = me.registration.memberships ?? [];
  const jersey = !teams.length || teams.some((team) => !team.numeral);
  return {
    subject: JSON.stringify([
      me.personId,
      teams.map((team) => [team.id, team.numeral]),
    ]),
    steps: [
      "player-register",
      ...(jersey ? ["player-jersey"] : []),
      teams.length ? "player-memberships" : "player-team",
    ],
  };
}

/** Everything of Stride stands in this one frame, which stays from page to page. */
export function StrideFrame() {
  const scope = useWorkspace();
  const { guild, server } = scope;
  const router = useRouter();
  const teamOn = moduleOn(scope, "team");
  const profile = useQuery({ ...profileQuery(guild), enabled: false }).data;
  const timeZone = profile?.timeZone;
  useEffect(keepBag, []);
  useFill((get) =>
    playerPlan(
      guild,
      scope,
      serverNowMs(scope.serverClock) / 1000,
      timeZone,
    )(get),
  );
  const identity = useQuery({
    ...meQuery(guild),
    enabled: teamOn,
    retry: false,
  });
  const me =
    teamOn && identity.isSuccess && identity.data.guildId === guild
      ? identity.data
      : undefined;
  const answers = useAnswers(
    guild,
    profile?.profile.discord_id,
    // The token of the person whose answers these are, from the same read.
    profile?.csrf || undefined,
  );
  // A later read that failed leaves the header and the account what they knew.
  const known =
    me ??
    (teamOn &&
    identity.data?.guildId === guild &&
    !accessRefused(identity.error)
      ? identity.data
      : undefined);
  const saved = useQuery({ ...savedHeaderQuery(guild), enabled: teamOn });
  const header = useMemo(
    () =>
      known
        ? headerOf(known)
        : teamOn && !accessRefused(identity.error)
          ? (saved.data ?? undefined)
          : undefined,
    [known, teamOn, identity.error, saved.data],
  );
  // Once the read has failed, the list of apps says who this is. Not before: the
  // header would name the server and then the team.
  const apps = useQuery({ ...appsQuery(), enabled: false }).data;
  const listed =
    header || !identity.isError
      ? undefined
      : apps?.apps
          .find((app) => app.id === "player")
          ?.servers.find((item) => item.guildId === guild);
  const current = useSearch({ strict: false });
  // The trip has a page of its own under the address that phones and tests know.
  const phone = usePhone();
  const onTrip = /^trips(\.|$)/.test(current.preference ?? "");
  const page = useRouterState({
    select: ({ matches }) =>
      matches.at(-1)?.fullPath.replace(/\/$/, "") as string | undefined,
  });
  const { facts, tell } = usePageFacts();
  const { team: selected, teamPicker, themeTeamId, teamLoading } = facts;
  useTourPlan("strideJoin", registrationPlan(me));
  useTourPlan(
    "strideMessages",
    identity.isLoading
      ? undefined
      : me?.personId && me.prefs
        ? {
            subject: me.personId,
            ...(["settings", "reminders", "sub-requests"].includes(
              current.side?.split("/")[0] ?? "",
            ) && {
              offer: false,
              steps: [
                "player-messages",
                "player-reminders",
                "player-sub-requests",
              ],
            }),
          }
        : { steps: [] },
  );
  const onHone = page === playerPaths.hone;
  const contextual = header?.teams.find(
    (t) =>
      t.id ===
      (themeTeamId ?? selected?.id ?? (onHone ? current.team : undefined)),
  );
  const preference = usePreferredTeam(header);
  const seasonPage = page === playerPaths.profile || page === playerPaths.games;
  // My season, Upcoming and Results start with all teams; Leaders and Team are of one.
  const oneTeam =
    header?.teams.length === 1 ||
    current.segment === "leaders" ||
    current.view === "team" ||
    current.view === "goals";
  const preferred =
    !onHone && !teamPicker && !seasonPage && page !== playerPaths.game
      ? preference.preferred
      : undefined;
  const honeTeam =
    contextual ??
    preferred ??
    (!onHone && header?.teams.length === 1 ? header.teams[0] : undefined);
  const memberships = header?.memberships ?? [];
  const ownTeam = preference.preferred ?? header?.teams[0];
  // Where the page shows one team, that one stands in the bar while it reads. Across all teams
  // there is no one team to name, and no one number to wear.
  const barTeam = seasonPage
    ? (header?.teams.find((t) => t.id === current.team) ??
      (oneTeam ? ownTeam : undefined))
    : undefined;
  const number =
    memberships.find((team) => team.id === (honeTeam ?? barTeam)?.id)
      ?.numeral ||
    (header?.numeral &&
    !memberships.some((team) => team.numeral && team.numeral !== header.numeral)
      ? header.numeral
      : undefined);
  // Without a choice, training opens for the team that its page would take.
  const training = honeTeam ?? ownTeam;
  // Without a team, or with no read that could name one, its page is still a place of
  // the menu and the bar, by its plain name.
  const level =
    levelOf(training) ??
    ((header ? !header.teams.length : identity.isError) ? "basic" : undefined);
  const shown = selected ?? preferred ?? barTeam;
  // The slot stays empty while registration decides between the team and its club.
  const named =
    (teamLoading && !barTeam) || (identity.isLoading && !header)
      ? undefined
      : (memberships.find((entry) => entry.id === shown?.id) ??
        shown ??
        (memberships.length === 1 ? memberships[0] : undefined) ??
        (server && { name: server.name, logo: server.icon }));
  // Where the team cannot be read the server stands for it, as in the other apps.
  const standing =
    named ?? (listed && { name: listed.name, logo: listed.icon });

  // Discord's own parameters stay with every link inside its window.
  const kept = JSON.stringify(scopedSearch(current, guild));
  const link = useMemo(() => {
    const own = JSON.parse(kept) as Search;
    return (path: string, values: Search = {}) =>
      path + router.options.stringifySearch({ ...own, ...values });
  }, [kept, router]);
  // The frame itself never asks for a fact.
  const home = useQuery({ ...homeQuery(guild), enabled: false }).data;
  const read = teamOn && home?.guildId === guild ? home : undefined;
  const games = useMemo(() => gamesAhead(read), [read]);
  // The slats of the bar: how many things wait. Film and drills are no duty.
  const next = useJobsRead(read, answers.ops);
  const [held] = useKept();
  const jobs = useMemo(
    () => (next.read ? strideJobs(next.read, held, next.now) : undefined),
    [next.read, held, next.now],
  );
  const plans = useMemo(() => read && strideFacts(read, read.now), [read]);
  const side = useSide();
  const count = useNoticeCount(guild, read);
  const place = me?.kind === "goalie" ? "G" : me?.positions[0];
  const position = place && POSITION_NAMES[place];
  // What the search finds beyond the menu, as far as it has been read when it opens.
  const client = useQueryClient();
  const [seek, setSeek] = useState(0);
  const onSeek = useCallback(() => setSeek((times) => times + 1), []);
  const found = useMemo(
    () => (seek ? alreadyRead(client, guild) : { games: [], mates: [] }),
    [client, guild, seek],
  );
  const crests = useMemo(
    () => crestsOf([...games, ...found.games], opponentTeam),
    [games, found],
  );
  const sharpening = moduleOn(scope, "sharpening");
  const ice = moduleOn(scope, "stick-puck");
  const registered = !!header?.personId;
  const line = me ? lineOf(me.stats) : null;
  const figure = me && line && figureOf(line, inGoal(me.kind, line));
  const season = figure ? `${figure.number} ${figure.of}` : undefined;
  const rostered = registered && header.teams.length > 0;
  const blocked = useBlockedCount(guild);
  const messages = registered && (!me || !!me.prefs);
  const trainingTeam = training?.id;
  const entries = useMemo(
    () =>
      stridePlaces(
        {
          link,
          games,
          facts: plans,
          position,
          sharpening,
          ice,
          number,
          season,
          registered,
          rostered,
          messages,
          blocked,
          trainingTeam,
          onTraining: onHone,
          team: teamOn,
          phone: installed("player"),
          when: (row) => {
            const zone = readerZone(row.startsAt, row.timeZone);
            return `${dayWord(row.startsAt, read?.now ?? row.startsAt, zone)} ${clock(row.startsAt, zone)}`;
          },
        },
        level,
      ),
    [
      link,
      games,
      plans,
      position,
      sharpening,
      ice,
      number,
      season,
      registered,
      rostered,
      messages,
      blocked,
      trainingTeam,
      onHone,
      teamOn,
      read?.now,
      level,
    ],
  );
  const beyond = useMemo(() => {
    const listed = new Set(games.map((row) => row.id));
    return [
      ...found.mates.map(({ entry, team }) => ({
        ...entry,
        to: link(
          playerPaths.person.replace("$personId", encodeURIComponent(entry.to)),
          team ? { team } : {},
        ),
      })),
      ...found.games
        .filter((row) => row.kind !== "practice" && !listed.has(row.id))
        .sort((a, b) => b.startsAt - a.startsAt)
        .map((row) => {
          const zone = readerZone(row.startsAt, row.timeZone);
          return {
            id: `game ${row.id}`,
            group: "games" as const,
            sign: `crest:${row.id}` as const,
            name: row.opponent || OPPONENT_FALLBACK,
            to: link(
              playerPaths.game.replace("$gameId", encodeURIComponent(row.id)),
            ),
            words: "game",
            fact: {
              text: `${dateShort(row.startsAt, zone)}, ${clock(row.startsAt, zone)}`,
            },
          };
        }),
    ];
  }, [found, games, link]);
  const bar = useMemo(
    () => strideBar({ link, team: teamOn && (!header || rostered) }, entries),
    [link, teamOn, header, rostered, entries],
  );
  const spot = useMemo(
    () => ({
      data: me,
      isLoading: identity.isLoading,
      preferredTeamId: preferred?.id,
      ownTeam,
      teams: header?.teams,
      failed: teamOn ? (identity.error ?? undefined) : undefined,
      retry: () => void identity.refetch(),
    }),
    [
      me,
      identity.isLoading,
      preferred?.id,
      ownTeam,
      header?.teams,
      teamOn,
      identity.error,
      identity.refetch,
    ],
  );
  return (
    <AppFrame
      app="player"
      level={level}
      entries={entries}
      marked={facts.marked}
      answers={beyond}
      onSeek={onSeek}
      jobs={jobs}
      bar={bar}
      teams={crests}
      viewer={{
        name: header?.name ?? listed?.identity?.name,
        number: number ?? listed?.identity?.number,
      }}
      where={
        standing && {
          name: standing.name,
          sign: <Crest team={clubCrest(standing)} size={28} decorative />,
        }
      }
      tools={
        teamOn && me?.gameDay && !appWindow()
          ? [
              {
                name: `Open in ${APP_NAMES.gameday}`,
                word: APP_NAMES.gameday,
                sign: <AppMark app="gameday" />,
                to: link("/apps/gameday"),
              },
            ]
          : undefined
      }
      notices={
        teamOn
          ? {
              count,
              open: side.name === "messages",
              onPress: () => side.open("messages"),
            }
          : undefined
      }
      themeTeams={!teamOn ? [] : teamLoading ? undefined : header?.teams}
      themeTeamId={
        themeTeamId === undefined
          ? (selected?.id ?? preferred?.id)
          : themeTeamId
      }
      sides={strideSides(teamOn)}
      account={
        <PlayerAccount
          me={known}
          header={header}
          number={number}
          current={honeTeam}
          onTeam={preference.select}
          teamPicker={teamPicker}
          onHone={onHone}
          inGame={page === playerPaths.game}
          registered={header ? registered : undefined}
          sharpening={sharpening}
          onRetry={
            teamOn && identity.isError && !accessRefused(identity.error)
              ? () => void identity.refetch()
              : undefined
          }
        />
      }
    >
      <link rel="stylesheet" href={styles} precedence="player" />
      {teamOn && <HoneStyles open={onHone} />}
      <PageTells value={tell}>
        <PlayerIdentity.Provider value={spot}>
          <AnswersContext.Provider value={answers}>
            {onTrip && phone ? (
              <Suspense fallback={<Pending page />}>
                <TripPage phone={phone} />
              </Suspense>
            ) : (
              <Outlet />
            )}
            <HeldAnswers held={answers.held} />
          </AnswersContext.Provider>
        </PlayerIdentity.Provider>
      </PageTells>
    </AppFrame>
  );
}

const SIGNS = {
  calendar: <CalendarDays />,
  games: <Goal />,
  skates: <IceSkate />,
  bag: <Package />,
  rink: <MapPin />,
  rules: <BookOpen />,
  blocked: <Ban />,
  settings: <Settings />,
} satisfies Record<string, ReactElement>;

/** A page of Stride from before the redesign. */
export function PlayerPage({
  sign,
  back,
  className = "",
  ...page
}: Omit<ComponentProps<typeof OldPage>, "sign" | "back"> & {
  sign?: keyof typeof SIGNS;
  back?: GameBack;
}) {
  return (
    <OldPage
      {...page}
      className={`player-page ${className}`}
      sign={sign && SIGNS[sign]}
      back={
        back &&
        ((icon) => (
          <Link
            className="button button--quiet old-page__back"
            to={back.to}
            params={back.params}
            search={back.search}
            replace={back.replace}
          >
            {icon} {back.label ? `Back to ${back.label}` : "Back"}
          </Link>
        ))
      }
    />
  );
}

import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  BookOpen,
  CalendarDays,
  CircleUserRound,
  Disc3,
  Goal,
  House,
} from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { RULES } from "../../../src/copy";
import { APP_NAMES, interfaceMarkPath } from "../../../src/core/app-names";
import { moduleOn } from "../../../src/core/module-registry";
import { appsQuery, embedded, rememberServer } from "../../client";
import { playerPaths } from "../../routes";
import { useTourPlan } from "../../tour/context";
import { scopedSearch, useWorkspace } from "../../workspace";
import { CalendarRowStyles } from "../calendar/row";
import { ServerChoice } from "../server-choice";
import {
  AccountLink,
  AppHeader,
  AppNav,
  AppPage,
  AppShell,
  type GameBack,
  type HeaderTeam,
  HeaderTeamLabel,
} from "../shell";
import { meQuery, type PlayerMe } from "./api";
import styles from "./player.css?url";
import { profileTeams } from "./shared";

// The header and the player’s spot belong to the same registration. A row
// mounting after a failed read must not start that read again.
const PlayerIdentity = createContext<{
  data: PlayerMe | undefined;
  isLoading: boolean;
}>({ data: undefined, isLoading: false });
export const usePlayerIdentity = () => useContext(PlayerIdentity);

const TABS = [
  { to: playerPaths.home, label: "Home", icon: House },
  { to: playerPaths.schedule, label: "Calendar", icon: CalendarDays },
  { to: playerPaths.games, label: "Games", icon: Goal },
  { to: playerPaths.sharpening, label: "Sharpening", icon: Disc3 },
  { to: playerPaths.profile, label: "Profile", icon: CircleUserRound },
] as const;

type Team = HeaderTeam & { id?: string };

// Keep the header slot while registration determines both the club and the Rally shortcut.
function PlayerTeam({
  selected,
  me,
  loading,
}: {
  selected?: Team;
  me?: PlayerMe;
  loading: boolean;
}) {
  const { guild, server } = useWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const { data, isLoading } = useQuery(appsQuery());
  if (loading || (!embedded && isLoading)) return null;
  const teams = me ? profileTeams(me) : [];
  const team =
    teams.find((entry) => entry.id === selected?.id) ??
    selected ??
    (teams.length === 1 ? teams[0] : undefined) ??
    (server && { name: server.name, logo: server.icon });
  if (!team) return null;
  const clubs = data?.apps.find((app) => app.id === "player")?.servers;
  const label = <HeaderTeamLabel team={team} />;
  if (embedded || !clubs || clubs.length < 2) return label;
  return (
    <ServerChoice
      servers={clubs}
      selected={clubs.find((club) => club.guildId === guild)}
      label={label}
      teamName={team.name}
      onChange={(id) => {
        rememberServer(id);
        void navigate({
          to: playerPaths.home,
          search: scopedSearch(search, id),
          replace: true,
        });
      }}
    />
  );
}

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

export function PlayerApp({
  title,
  back,
  children,
  team: selected,
  themeTeamId,
  teamLoading,
  fullBleed,
  actions,
  customHeading,
}: {
  title: string;
  back?: GameBack;
  children: ReactNode;
  team?: Team;
  themeTeamId?: string | null;
  teamLoading?: boolean;
  fullBleed?: boolean;
  actions?: ReactNode;
  customHeading?: boolean;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const teamOn = moduleOn(scope, "team");
  const identity = useQuery({
    ...meQuery(guild),
    enabled: teamOn,
    retry: false,
  });
  const me =
    teamOn && identity.isSuccess && identity.data.guildId === guild
      ? identity.data
      : undefined;
  const number =
    me?.numeral &&
    !profileTeams(me).some(
      (team) => team.numeral && team.numeral !== me.numeral,
    )
      ? me.numeral
      : undefined;
  const current = useSearch({ strict: false });
  const search = scopedSearch(current, guild);
  const page = useRouterState({
    select: ({ matches }) => matches.at(-1)?.routeId,
  });
  useTourPlan("strideJoin", registrationPlan(me));
  useTourPlan(
    "strideMessages",
    identity.isLoading
      ? undefined
      : me?.personId && me.prefs
        ? {
            subject: me.personId,
            ...(page === playerPaths.settings && {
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
  const currentTab =
    page === playerPaths.game
      ? current.origin === "schedule"
        ? playerPaths.schedule
        : playerPaths.games
      : page === playerPaths.person || page === playerPaths.settings
        ? playerPaths.profile
        : page;
  const tabs = TABS.filter(({ to }) =>
    to === playerPaths.games
      ? teamOn
      : to === playerPaths.sharpening
        ? moduleOn(scope, "sharpening")
        : true,
  );
  return (
    <AppShell
      app="player"
      title={title}
      label={APP_NAMES.player}
      header={
        <AppHeader
          app="player"
          themeTeams={
            teamOn && !teamLoading && identity.isSuccess && me ? me.teams : []
          }
          themeTeamId={themeTeamId === undefined ? selected?.id : themeTeamId}
          back={back}
          nav={
            <AppNav label={APP_NAMES.player}>
              {tabs.map(({ to, label, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  search={search}
                  activeOptions={{ exact: true }}
                  aria-current={currentTab === to ? "page" : undefined}
                >
                  <Icon aria-hidden />
                  <span>{label}</span>
                </Link>
              ))}
            </AppNav>
          }
          context={
            <PlayerTeam
              selected={selected}
              me={me}
              loading={teamLoading || identity.isLoading}
            />
          }
          identity={
            <AccountLink profile={playerPaths.profile} number={number} />
          }
        >
          {teamOn && me?.gameDay && (
            <Link
              to="/apps/gameday"
              search={search}
              className="button button--quiet icon-button"
              aria-label={APP_NAMES.gameday}
              title={APP_NAMES.gameday}
            >
              <img
                src={interfaceMarkPath("gameday", "snow")}
                width="23"
                height="23"
                alt=""
              />
            </Link>
          )}
          {teamOn && (
            <Link
              to={playerPaths.rules}
              search={search}
              className="button button--quiet icon-button player-header__rules"
              aria-label={RULES}
              title={RULES}
              activeProps={{ "aria-current": "page" }}
            >
              <BookOpen aria-hidden size={20} />
            </Link>
          )}
        </AppHeader>
      }
    >
      <link rel="stylesheet" href={styles} precedence="player" />
      <CalendarRowStyles />
      <AppPage
        className={fullBleed ? "player-page" : "player-page app-content"}
      >
        {!fullBleed &&
          !customHeading &&
          (actions !== undefined ? (
            <div className="page-heading">
              <h1>{title}</h1>
              {actions}
            </div>
          ) : (
            <h1>{title}</h1>
          ))}
        <PlayerIdentity.Provider
          value={{ data: me, isLoading: identity.isLoading }}
        >
          {children}
        </PlayerIdentity.Provider>
      </AppPage>
    </AppShell>
  );
}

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
import { scopedSearch, useWorkspace } from "../../workspace";
import { ServerChoice } from "../server-choice";
import {
  AccountLink,
  AppHeader,
  AppNav,
  AppPage,
  AppShell,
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
  { to: playerPaths.schedule, label: "Schedule", icon: CalendarDays },
  { to: playerPaths.games, label: "Games", icon: Goal },
  { to: playerPaths.sharpening, label: "Sharpening", icon: Disc3 },
  { to: playerPaths.profile, label: "Profile", icon: CircleUserRound },
] as const;

export function PlayerApp({
  title,
  children,
  team: selected,
  fullBleed,
  actions,
  customHeading,
}: {
  title: string;
  children: ReactNode;
  team?: HeaderTeam & { id?: string };
  fullBleed?: boolean;
  actions?: ReactNode;
  customHeading?: boolean;
}) {
  const scope = useWorkspace();
  const navigate = useNavigate();
  const { guild, server } = scope;
  const { data } = useQuery(appsQuery());
  const me = useQuery({ ...meQuery(guild), retry: false });
  const search = scopedSearch(useSearch({ strict: false }), guild);

  const teams = me.data ? profileTeams(me.data) : [];
  const team =
    teams.find((entry) => entry.id === selected?.id) ??
    selected ??
    (teams.length === 1 ? teams[0] : undefined) ??
    (server && { name: server.name, logo: server.icon });
  const clubs = data?.apps.find((app) => app.id === "player")?.servers;
  // The team and the Rally shortcut share this read. A server button must
  // never be replaced under the pointer by a new shortcut.
  const canSwitch = !embedded && !me.isLoading && clubs && clubs.length > 1;
  const onProfile = useRouterState({
    select: ({ matches }) =>
      matches.some(
        ({ routeId }) =>
          routeId === playerPaths.person || routeId === playerPaths.settings,
      ),
  });
  const teamOn = moduleOn(scope, "team");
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
          nav={
            <AppNav label={APP_NAMES.player}>
              {tabs.map(({ to, label, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  search={search}
                  activeOptions={{ exact: to === playerPaths.home }}
                  activeProps={{ "aria-current": "page" }}
                  {...(onProfile && to === playerPaths.profile
                    ? { "aria-current": "page" }
                    : {})}
                >
                  <Icon aria-hidden />
                  <span>{label}</span>
                </Link>
              ))}
            </AppNav>
          }
          context={
            team &&
            (canSwitch ? (
              <ServerChoice
                servers={clubs}
                selected={clubs.find((club) => club.guildId === guild)}
                label={<HeaderTeamLabel team={team} />}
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
            ) : (
              <HeaderTeamLabel team={team} />
            ))
          }
          identity={
            <AccountLink
              profile={playerPaths.profile}
              number={me.data?.numeral}
            />
          }
        >
          {teamOn && me.data?.gameDay && (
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
        <PlayerIdentity.Provider value={me}>{children}</PlayerIdentity.Provider>
      </AppPage>
    </AppShell>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState, useSearch } from "@tanstack/react-router";
import { CalendarDays, Disc3, Goal, House, Settings } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { APP_NAMES } from "../../../src/core/app-names";
import { moduleOn } from "../../../src/core/module-registry";
import { profileQuery } from "../../client";
import { appWindow } from "../../hosts";
import { useFill } from "../../offline/fill";
import { ProductIcon } from "../../product-icon";
import { accessRefused } from "../../query-client";
import { playerPaths } from "../../routes";
import { serverNowMs } from "../../server-clock";
import { useTourPlan } from "../../tour/context";
import { scopedSearch, useWorkspace } from "../../workspace";
import type { TeamPicker } from "../account-center";
import { HoneNav } from "../hone/mark";
import { HoneMenu } from "../hone/menu";
import { HoneStyles } from "../hone/styles";
import {
  AppHeader,
  AppNav,
  AppPage,
  AppShell,
  type GameBack,
  type HeaderTeam,
  HeaderTeamLabel,
} from "../shell";
import { playerPlan } from "./ahead";
import { meQuery, type PlayerMe, type Read, savedHeaderQuery } from "./api";
import { headerOf, type PlayerHeader } from "./header";
import styles from "./player.css?url";
import { PlayerAccount, usePreferredTeam } from "./quick-settings";

// The header and the player’s spot belong to the same registration. A row
// mounting after a failed read must not start that read again.
const PlayerIdentity = createContext<{
  data: Read<PlayerMe> | undefined;
  isLoading: boolean;
  preferredTeamId?: string;
}>({ data: undefined, isLoading: false });
export const usePlayerIdentity = () => useContext(PlayerIdentity);

const TABS = [
  { to: playerPaths.home, label: "Home", icon: House },
  { to: playerPaths.schedule, label: "Calendar", icon: CalendarDays },
  { to: playerPaths.games, label: "Games", icon: Goal },
  { to: playerPaths.hone, label: "Hone", icon: HoneNav },
  { to: playerPaths.sharpening, label: "Sharpening", icon: Disc3 },
  { to: playerPaths.settings, label: "Settings", icon: Settings },
] as const;

type Team = HeaderTeam & { id?: string };

// Keep the header slot while registration determines both the club and the Rally shortcut.
function PlayerTeam({
  selected,
  header,
  loading,
}: {
  selected?: Team;
  header?: PlayerHeader;
  loading: boolean;
}) {
  const { server } = useWorkspace();
  if (loading) return null;
  const teams = header?.memberships ?? [];
  const team =
    teams.find((entry) => entry.id === selected?.id) ??
    selected ??
    (teams.length === 1 ? teams[0] : undefined) ??
    (server && { name: server.name, logo: server.icon });
  return team ? <HeaderTeamLabel team={team} /> : null;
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
  teamPicker,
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
  teamPicker?: TeamPicker;
  themeTeamId?: string | null;
  teamLoading?: boolean;
  fullBleed?: boolean;
  actions?: ReactNode;
  customHeading?: boolean;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const teamOn = moduleOn(scope, "team");
  const { timeZone } =
    useQuery({
      ...profileQuery(guild),
      enabled: false,
    }).data ?? {};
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
  const saved = useQuery({ ...savedHeaderQuery(guild), enabled: teamOn });
  const header = useMemo(
    () =>
      me
        ? headerOf(me)
        : teamOn && !accessRefused(identity.error)
          ? (saved.data ?? undefined)
          : undefined,
    [me, teamOn, identity.error, saved.data],
  );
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
  const selectedPage = page === playerPaths.rules ? back?.to : page;
  const currentTab =
    selectedPage === playerPaths.game
      ? (page === playerPaths.rules ? back?.search : current)?.origin ===
        "schedule"
        ? playerPaths.schedule
        : playerPaths.games
      : selectedPage === playerPaths.person
        ? playerPaths.profile
        : selectedPage;
  const onHone = page === playerPaths.hone;
  const contextual = header?.teams.find(
    (t) =>
      t.id ===
      (themeTeamId ?? selected?.id ?? (onHone ? current.team : undefined)),
  );
  const preference = usePreferredTeam(header);
  const preferred =
    !onHone && !teamPicker && page !== playerPaths.game
      ? preference.preferred
      : undefined;
  const honeTeam =
    contextual ??
    preferred ??
    (!onHone && header?.teams.length === 1 ? header.teams[0] : undefined);
  const memberships = header?.memberships ?? [];
  const number =
    memberships.find((team) => team.id === honeTeam?.id)?.numeral ||
    (header?.numeral &&
    !memberships.some((team) => team.numeral && team.numeral !== header.numeral)
      ? header.numeral
      : undefined);
  const tabs = TABS.filter(({ to }) =>
    to === playerPaths.games || to === playerPaths.hone
      ? teamOn
      : to === playerPaths.sharpening
        ? !teamOn && moduleOn(scope, "sharpening")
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
          themeTeams={!teamOn ? [] : teamLoading ? undefined : header?.teams}
          themeTeamId={
            themeTeamId === undefined
              ? (selected?.id ?? preferred?.id)
              : themeTeamId
          }
          back={back}
          nav={
            <AppNav label={APP_NAMES.player}>
              {tabs.map(({ to, label, icon: Icon }) =>
                to === playerPaths.hone && honeTeam?.hone === "plus" ? (
                  <HoneMenu
                    key={to}
                    team={honeTeam.id}
                    current={currentTab === to}
                  />
                ) : (
                  <Link
                    key={to}
                    to={to}
                    className={to === playerPaths.hone ? "hone-nav" : undefined}
                    search={
                      to === playerPaths.hone
                        ? scopedSearch(current, guild, { team: honeTeam?.id })
                        : search
                    }
                    activeOptions={{ exact: true }}
                    aria-current={currentTab === to ? "page" : undefined}
                  >
                    {to === playerPaths.hone ? (
                      <HoneNav tier={honeTeam?.hone} />
                    ) : (
                      <>
                        <Icon aria-hidden />
                        <span>{label}</span>
                      </>
                    )}
                  </Link>
                ),
              )}
            </AppNav>
          }
          context={
            <PlayerTeam
              selected={selected ?? preferred}
              header={header}
              loading={teamLoading || (identity.isLoading && !header)}
            />
          }
          identity={
            <PlayerAccount
              me={me}
              header={header}
              number={number}
              current={honeTeam}
              onTeam={preference.select}
              teamPicker={teamPicker}
              onHone={onHone}
              inGame={page === playerPaths.game}
            />
          }
        >
          {teamOn && me?.gameDay && !appWindow() && (
            <Link
              to="/apps/gameday"
              search={search}
              className="button button--quiet icon-button"
              aria-label={APP_NAMES.gameday}
              title={APP_NAMES.gameday}
            >
              <ProductIcon app={"gameday"} width="23" height="23" alt="" />
            </Link>
          )}
        </AppHeader>
      }
    >
      <link rel="stylesheet" href={styles} precedence="player" />
      {teamOn && <HoneStyles open={page === playerPaths.hone} />}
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
          value={{
            data: me,
            isLoading: identity.isLoading,
            preferredTeamId: preferred?.id,
          }}
        >
          {children}
        </PlayerIdentity.Provider>
      </AppPage>
    </AppShell>
  );
}

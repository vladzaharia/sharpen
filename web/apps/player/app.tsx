import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarDays,
  CircleUserRound,
  House,
  Snowflake,
  Swords,
} from "lucide-react";
import type { ReactNode } from "react";
import { RULES } from "../../../src/copy";
import { APP_NAMES, appMarkPath } from "../../../src/core/app-names";
import { Crest, JerseyDisc } from "../../brand";
import { appHref, appsQuery, embedded } from "../../client";
import { playerPaths } from "../../routes";
import { Avatar } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AppHeader, AppShell } from "../shell";
import { meQuery } from "./api";
import { profileTeams } from "./shared";
import "./css/app.css";

const TABS = [
  { to: playerPaths.home, label: "Home", icon: House },
  { to: playerPaths.schedule, label: "Schedule", icon: CalendarDays },
  { to: playerPaths.games, label: "Games", icon: Swords },
  { to: playerPaths.sharpening, label: "Sharpening", icon: Snowflake },
  { to: playerPaths.profile, label: "Profile", icon: CircleUserRound },
] as const;

/** The Player app frame: tabs at the bottom on a phone and down the left from a tablet up. */
export function PlayerApp({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const { guild, server } = useWorkspace();
  const { data } = useQuery(appsQuery());
  const only = data?.apps.length === 1 ? data.apps[0] : undefined;
  const avatar = (
    <Avatar name={server?.name ?? "Sharpen"} src={server?.icon} size={28} />
  );
  const me = useQuery({ ...meQuery(guild), retry: false });
  const search = scopedSearch({}, guild);
  const path = useRouterState({ select: (state) => state.location.pathname });
  // Settings lives under Profile.
  const onSettings = path.startsWith(playerPaths.settings);
  const teams =
    path === playerPaths.home && me.data ? profileTeams(me.data) : [];
  const homeTeam = teams.length === 1 ? teams[0] : undefined;
  const gameDay = me.data?.gameDay === true;
  const numeral = me.data?.numeral;
  return (
    <AppShell
      app="player"
      title={title}
      label={APP_NAMES.player}
      dock={
        <nav className="player-tabs" aria-label={APP_NAMES.player}>
          {TABS.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              search={search}
              className="player-tab"
              activeOptions={{ exact: to === playerPaths.home }}
              activeProps={{ "aria-current": "page", "data-active": "" }}
              {...(onSettings && to === playerPaths.profile
                ? { "aria-current": "page", "data-active": "" }
                : {})}
            >
              {to === playerPaths.profile && numeral ? (
                <JerseyDisc number={numeral} size={24} variant="default" />
              ) : (
                <Icon aria-hidden />
              )}
              <span>{label}</span>
            </Link>
          ))}
          {gameDay ? (
            <Link
              to="/apps/gameday"
              search={search}
              className="player-tab player-tab--gameday"
            >
              <img src={appMarkPath("gameday")} width="22" height="22" alt="" />
              <span>{APP_NAMES.gameday}</span>
            </Link>
          ) : null}
          <div className="player-reference">
            <Link
              to={playerPaths.rules}
              search={search}
              className="player-tab player-tab--rules"
              activeProps={{ "aria-current": "page", "data-active": "" }}
            >
              <BookOpen aria-hidden />
              <span>{RULES}</span>
            </Link>
          </div>
        </nav>
      }
      header={
        <AppHeader
          app="player"
          title={homeTeam?.name ?? title}
          lead={
            homeTeam && (
              <Crest
                team={{ name: homeTeam.name, logoUrl: homeTeam.logo }}
                size={22}
                decorative
              />
            )
          }
          home={{ to: playerPaths.home, search }}
        >
          {gameDay ? (
            <Link
              to="/apps/gameday"
              search={search}
              className="button button--secondary player-header__gameday"
            >
              <img src={appMarkPath("gameday")} width="18" height="18" alt="" />
              {APP_NAMES.gameday}
            </Link>
          ) : null}
          <Link
            to={playerPaths.rules}
            search={search}
            className="player-server player-header__rules"
            aria-label={RULES}
            title={RULES}
            activeProps={{ "aria-current": "page" }}
          >
            <BookOpen aria-hidden size={20} />
          </Link>
          {only &&
            !embedded &&
            (only.servers.length > 1 ? (
              <Link
                className="player-server"
                aria-label="Switch server"
                title="Switch server"
                to="/apps"
                search={{ ...search, from: "app" }}
              >
                {avatar}
              </Link>
            ) : (
              <a
                className="player-server"
                aria-label="Account"
                title="Account"
                href={appHref(`/signin?guild=${guild}`)}
              >
                {avatar}
              </a>
            ))}
        </AppHeader>
      }
    >
      <div className="app-page">
        <div className="player-page">{children}</div>
      </div>
    </AppShell>
  );
}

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
import { JerseyDisc } from "../../brand";
import { playerPaths } from "../../routes";
import { Avatar, Brand } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AppShell } from "../shell";
import { meQuery } from "./api";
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
  const me = useQuery({ ...meQuery(guild), retry: false });
  const search = scopedSearch({}, guild);
  const path = useRouterState({ select: (state) => state.location.pathname });
  // Settings lives under Profile.
  const onSettings = path.startsWith(playerPaths.settings);
  const gameDay = me.data?.gameDay === true;
  const numeral = me.data?.numeral;
  return (
    <AppShell
      app="player"
      title={title}
      label={APP_NAMES.player}
      dock={
        <>
          <Brand
            app="player"
            to={playerPaths.home}
            search={search}
            className="player-brand"
          />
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
                <img
                  src={appMarkPath("gameday")}
                  width="22"
                  height="22"
                  alt=""
                />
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
        </>
      }
    >
      <header className="app-header player-header">
        <img
          className="player-header__logo"
          src={appMarkPath("player")}
          width="28"
          height="28"
          alt={APP_NAMES.player}
        />
        <h1>{title}</h1>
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
        <Link
          to="/apps"
          search={{ ...search, from: "app" }}
          className="player-server"
          aria-label={server?.name ? `${server.name}, all apps` : "All apps"}
        >
          <Avatar
            name={server?.name ?? "Sharpen"}
            src={server?.icon}
            size={32}
          />
        </Link>
      </header>
      <div className="app-page">
        <div className="player-page">{children}</div>
      </div>
    </AppShell>
  );
}

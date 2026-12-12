import { Link, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { CA_ONLY, HOME_BASE } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { Crest } from "../../brand";
import { ApiError } from "../../client";
import { stamp } from "../../team/format";
import { Button, Empty, Failure, Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AppShell } from "../shell";
import { useHome, useToday } from "./data";
import { GameHeader } from "./frame";
import { useOnline } from "./gameday";
import { HomeGame, HomeGameDock, HomeGameHead } from "./home-game";
import { HomeManage } from "./home-manage";
import type { Today } from "./ops";
import { useTeam } from "./team";

const offlineError = (error: unknown) =>
  !(error instanceof ApiError) || error.status === 0;

/** A message in the page's column, below the header. */
export function Page({
  children,
  wide = false,
}: {
  children: ReactNode;
  /** Home on a game day uses the width of a desktop. */
  wide?: boolean;
}) {
  return (
    <div className="app-page gd-page">
      <div className={wide ? "gd-home gd-home--wide" : "gd-home"}>
        {children}
      </div>
    </div>
  );
}

/** The way out to the launcher, for states where Back to Home would lead nowhere. */
export function ToApps() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className="button button--secondary"
      to="/apps"
      search={scopedSearch(search, guild, { from: "app" })}
    >
      {HOME_BASE}
    </Link>
  );
}

/** The way back from a game or a view that cannot open. */
export function ToHome() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className="button button--secondary"
      to="/apps/gameday"
      search={scopedSearch(search, guild)}
    >
      Back to Home
    </Link>
  );
}

/** Why Game Day will not open for this person, in one line. */
export const refusal = (error: ApiError) =>
  error.code === "teams-off" ? error.message : CA_ONLY;

/**
 * The frame of Home, of every team view and of the states: the title, Back, and what the page
 * keeps at the end (the team switch). The page under it changes; the header stays put.
 */
export function HomeFrame({
  title,
  lead,
  back,
  end,
  dock,
  children,
}: {
  title: string;
  /** Beside the title: the team's crest. */
  lead?: ReactNode;
  /** What stays at the bottom of the screen. */
  dock?: ReactNode;
  /** Home leaves for the launcher; a game or a view comes back to Home. */
  back?: {
    to: "/apps" | "/apps/gameday";
    search: Record<string, string | undefined>;
  };
  end?: ReactNode;
  children: ReactNode;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <AppShell
      app="gameday"
      title={APP_NAMES.gameday}
      label={APP_NAMES.gameday}
      dock={dock}
      header={
        <GameHeader
          title={title}
          lead={lead}
          back={
            back ?? {
              to: "/apps",
              search: scopedSearch(search, guild, { from: "app" }),
            }
          }
        >
          {end}
        </GameHeader>
      }
    >
      {children}
    </AppShell>
  );
}

/** A list that would not load: offline with Retry, or the Captains-only refusal. */
export function ListFailure({
  error,
  online,
  retry,
}: {
  error: Error;
  online: boolean;
  retry: () => void;
}) {
  if (error instanceof ApiError && error.status === 403)
    return <Empty action={<ToApps />}>{refusal(error)}</Empty>;
  return (
    <Failure
      error={
        offlineError(error) || !online ? new Error("You are offline.") : error
      }
      retry={retry}
      action={
        <>
          <Button onClick={retry}>Retry</Button>
          <ToApps />
        </>
      }
    />
  );
}

/** Which team Home shows, as a row of choices with each team's next game. Only for a person with more than one team. */
function TeamChooser({
  teams,
  current,
  games,
  timeZone,
  onSelect,
}: {
  teams: Today["teams"];
  current: string;
  games: Today["games"];
  timeZone: string;
  onSelect: (id: string) => void;
}) {
  return (
    <fieldset className="gd-chooser">
      <legend className="sr-only">Team</legend>
      {teams.map((team) => {
        const next = games
          .filter(
            (game) =>
              game.teamId === team.id &&
              game.status !== "cancelled" &&
              game.status !== "postponed",
          )
          .sort((a, b) => a.startsAt - b.startsAt)[0];
        return (
          <button
            type="button"
            key={team.id}
            className="gd-choice"
            aria-pressed={team.id === current}
            onClick={() => onSelect(team.id)}
          >
            <Crest
              team={{ name: team.name, logoUrl: team.logo }}
              size={22}
              decorative
            />
            <strong>{team.name}</strong>
            <small>{next ? stamp(next.startsAt, timeZone) : "No games"}</small>
          </button>
        );
      })}
    </fieldset>
  );
}

/** Home: the team's game when there is one today, else its games and who has not replied. */
export function Home() {
  const { guild } = useWorkspace();
  const online = useOnline();
  const list = useToday(guild);
  const { team, teams, select } = useTeam(
    list.data?.teams,
    guild,
    list.data?.timeZone,
  );
  const home = useHome(guild, team?.id);
  const today = home.data?.today ?? null;
  const frame = (
    children: ReactNode,
    wide = false,
    dock?: ReactNode,
    end?: ReactNode,
  ) => (
    <HomeFrame
      title={team?.name ?? APP_NAMES.gameday}
      lead={
        team && (
          <Crest
            team={{ name: team.name, logoUrl: team.logo }}
            size={22}
            decorative
          />
        )
      }
      dock={dock}
      end={end}
    >
      <Page wide={wide}>{children}</Page>
    </HomeFrame>
  );

  if (list.error)
    return frame(
      <ListFailure
        error={list.error}
        online={online}
        retry={() => void list.refetch()}
      />,
    );
  if (!list.data) return frame(<Pending page />);
  if (home.error)
    return frame(
      <ListFailure
        error={home.error}
        online={online}
        retry={() => void home.refetch()}
      />,
    );
  if (!team || !home.data) return frame(<Pending page />);

  const chooser = teams.length > 1 && (
    <TeamChooser
      teams={teams}
      current={team.id}
      games={list.data.games}
      timeZone={list.data.timeZone}
      onSelect={select}
    />
  );
  return frame(
    <>
      {chooser}
      {today ? (
        <HomeGame
          home={home.data}
          today={today}
          guild={guild}
          online={online}
        />
      ) : (
        <HomeManage home={home.data} guild={guild} online={online} />
      )}
    </>,
    Boolean(today),
    today && (
      <HomeGameDock
        game={{ ...today, timeZone: home.data.timeZone }}
        guild={guild}
      />
    ),
    today && (
      <HomeGameHead
        game={{ ...today, timeZone: home.data.timeZone }}
        guild={guild}
      />
    ),
  );
}

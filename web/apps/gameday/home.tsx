import { Link, useSearch } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { HOME_BASE } from "../../../src/copy";
import { ApiError } from "../../client";
import { clock, dayLabel } from "../../team/format";
import { Button, Empty, Failure, Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AppShell } from "../shell";
import { useHome, useToday } from "./data";
import { GameHeader } from "./frame";
import { AddGameSheet, CalledOffList, NoGames } from "./game-actions";
import { gameTitle, useOnline } from "./gameday";
import { relativeDay } from "./hero";
import { TeamSwitch, useTeam } from "./team";

const offlineError = (error: unknown) =>
  !(error instanceof ApiError) || error.status === 0;

/** A message in the page's column, below the header. */
export function Page({ children }: { children: ReactNode }) {
  return (
    <div className="app-page gd-page">
      <div className="gd-home">{children}</div>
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
  error.code === "teams-off" ? error.message : "Captains and alternates only.";

/**
 * The frame of Home, of every team view and of the states: the title, Back, and what the page
 * keeps at the end (the team switch). The page under it changes; the header stays put.
 */
export function HomeFrame({
  title,
  back,
  end,
  children,
}: {
  title: string;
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
      title="Game Day"
      label="Game Day"
      header={
        <GameHeader
          title={title}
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

/** Home, for now a plain list of the team's games. The Home package replaces this file's list. */
export function Home() {
  const { guild } = useWorkspace();
  const online = useOnline();
  const list = useToday(guild);
  const { team, teams, select } = useTeam(
    list.data?.teams,
    guild,
    list.data?.timeZone,
  );
  const [adding, setAdding] = useState(false);
  const home = useHome(guild, team?.id);
  const zone = list.data?.timeZone;
  const title = dayLabel(Date.now() / 1000, zone);
  const frame = (children: ReactNode) => (
    <HomeFrame
      title={title}
      end={<TeamSwitch team={team} teams={teams} onSelect={select} />}
    >
      {children}
    </HomeFrame>
  );

  if (list.error)
    return frame(
      <Page>
        <ListFailure
          error={list.error}
          online={online}
          retry={() => void list.refetch()}
        />
      </Page>,
    );
  if (!list.data)
    return frame(
      <Page>
        <Pending />
      </Page>,
    );

  if (home.error)
    return frame(
      <Page>
        <ListFailure
          error={home.error}
          online={online}
          retry={() => void home.refetch()}
        />
      </Page>,
    );
  if (team && !home.data)
    return frame(
      <Page>
        <Pending />
      </Page>,
    );

  const today = list.data;
  const ours = home.data?.team ?? null;
  const games = home.data
    ? [...(home.data.today ? [home.data.today] : []), ...home.data.upcoming]
    : [];
  const calledOff = (home.data?.calledOff ?? []).map((game) => ({
    ...game,
    team: ours,
  }));
  const addGame = (
    <Button disabled={!online} onClick={() => setAdding(true)}>
      Add game
    </Button>
  );
  return frame(
    <Page>
      {games.length ? (
        <>
          <ul className="player-panel gd-games">
            {games.map((game) => (
              <li key={game.id}>
                <Link
                  className="gd-game-row"
                  to="/apps/gameday/$gameId"
                  params={{ gameId: game.id }}
                  search={scopedSearch({}, guild)}
                >
                  <strong>
                    {gameTitle({ team: ours, opponent: game.opponent })}
                  </strong>
                  <small>
                    {relativeDay(
                      { startsAt: game.startsAt, timeZone: today.timeZone },
                      Date.now(),
                    )}
                    , {clock(game.startsAt, today.timeZone)}
                  </small>
                </Link>
              </li>
            ))}
          </ul>
          <div className="actions">{addGame}</div>
        </>
      ) : (
        <NoGames action={addGame} />
      )}
      {calledOff.length > 0 && (
        <CalledOffList
          games={calledOff}
          guild={guild}
          timeZone={today.timeZone}
        />
      )}
      {adding && (
        <AddGameSheet
          guild={guild}
          teamId={team?.id}
          onClose={() => setAdding(false)}
        />
      )}
    </Page>,
  );
}

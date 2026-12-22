import { Link, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { CA_ONLY } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";

import { ApiError } from "../../client";

import { mayPass } from "../../refusals";
import { Button, Empty, Failure, Pending } from "../../ui";
import { usePageDefaults } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AppPage, AppShell, type GameBack } from "../shell";
import { readFailure, type Home as TeamHome, useHome, useToday } from "./data";
import { GameHeader } from "./frame";
import { useOnline } from "./gameday";
import { HomeGame } from "./home-game";
import { HomeManage } from "./home-manage";
import type { Today } from "./ops";
import { RallyQueues } from "./queues";
import { useTeam } from "./team";

/** Secondary pages own the action beside their heading. */
export function Page({
  children,
  title,
}: {
  children: ReactNode;
  title?: string;
}) {
  return (
    <AppPage className="gd-page">
      <div className="app-content gd-home">
        {title && title !== APP_NAMES.gameday && <h1>{title}</h1>}
        {children}
      </div>
    </AppPage>
  );
}

/** The way back from a game or a view that cannot open. */
export function ToHome({ team }: { team?: string }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className="button button--secondary"
      to="/apps/gameday"
      search={scopedSearch(search, guild, { team })}
    >
      Back to Game day
    </Link>
  );
}

/** Why Game Day will not open for this person, in one line. */
export const refusal = (error: ApiError) =>
  mayPass(error) ? error.message : CA_ONLY;

export function HomeFrame({
  title,
  counts,
  team,
  themeTeamId,
  teamLoading,
  today,
  back,
  children,
}: {
  title: string;
  counts?: Pick<TeamHome, "players" | "subs">;
  team?: Today["teams"][number];
  themeTeamId?: string | null;
  teamLoading?: boolean;
  today?: Today;
  back?: GameBack;
  children: ReactNode;
}) {
  return (
    <AppShell
      app="gameday"
      title={title}
      label={APP_NAMES.gameday}
      header={
        <GameHeader
          team={team}
          themeTeamId={themeTeamId}
          teamLoading={teamLoading}
          counts={counts}
          today={today}
          back={back}
        />
      }
    >
      {children}
    </AppShell>
  );
}

/** A list that would not load: offline with Try again, or the Captains-only refusal. */
export function ListFailure({
  error,
  online,
  retry,
}: {
  error: Error | null;
  online: boolean;
  retry: () => void;
}) {
  if (error instanceof ApiError && error.status === 403)
    return <Empty>{refusal(error)}</Empty>;
  return <Failure error={readFailure(error, online)} retry={retry} />;
}

/** Home: the team's game when there is one today, else its games and who has not replied. */
export function Home() {
  const { guild } = useWorkspace();
  const online = useOnline();
  const list = useToday(guild);
  const { team, teams } = useTeam(list.data?.teams, guild, list.data?.timeZone);
  usePageDefaults({ guild, team: list.error ? undefined : team?.id });
  const home = useHome(guild, list.error ? undefined : team?.id, online);
  const today = home.data?.today ?? null;
  const frame = (children: ReactNode) => (
    <HomeFrame
      title={APP_NAMES.gameday}
      team={team}
      teamLoading={list.isLoading}
      today={list.data}
    >
      <Page>{children}</Page>
    </HomeFrame>
  );

  if (list.error || (!list.data && list.isPaused))
    return frame(
      <ListFailure
        error={list.error}
        online={online}
        retry={() => void list.refetch()}
      />,
    );
  if (!list.data) return frame(<Pending page />);
  if (!team)
    return frame(
      teams.length ? (
        <Empty action={<ToHome />}>Team not found.</Empty>
      ) : (
        <Empty
          action={
            <Button onClick={() => void list.refetch()}>Try again</Button>
          }
        >
          No teams.
        </Empty>
      ),
    );
  if (home.error || (!home.data && home.isPaused))
    return frame(
      <ListFailure
        error={home.error}
        online={online}
        retry={() => void home.refetch()}
      />,
    );
  if (!home.data) return frame(<Pending page />);

  return (
    <HomeFrame
      title={APP_NAMES.gameday}
      team={team}
      today={list.data}
      counts={home.data}
    >
      <RallyQueues
        guild={guild}
        team={team.id}
        gameId={today?.id}
        identity={list.data}
        refresh={list.refetch}
      >
        {today ? (
          <HomeGame
            key={today.id}
            home={home.data}
            today={today}
            guild={guild}
            online={online}
          />
        ) : (
          <HomeManage
            key={team.id}
            home={home.data}
            guild={guild}
            online={online}
          />
        )}
      </RallyQueues>
    </HomeFrame>
  );
}

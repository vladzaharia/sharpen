import { Link, useSearch } from "@tanstack/react-router";
import { type ReactNode, useContext, useLayoutEffect } from "react";
import { CA_ONLY } from "../../../src/copy";

import { ApiError } from "../../client";

import { mayPass } from "../../refusals";
import { Button, Empty, Failure, Pending } from "../../ui";
import { usePageDefaults } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { readFailure, useHome, useToday } from "./data";
import { useOnline } from "./gameday";
import { HomeGame } from "./home-game";
import { HomeManage } from "./home-manage";
import { RallyPage } from "./page";
import { RallyQueues } from "./queues";
import { useTeam } from "./team";
import { RallyTells } from "./tells";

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
  const counts = home.data;
  const tell = useContext(RallyTells);
  useLayoutEffect(() => {
    tell({
      counts: counts && { players: counts.players, subs: counts.subs },
    });
    return () => tell({ counts: undefined });
  }, [counts, tell]);
  const frame = (children: ReactNode) => (
    <RallyPage title="Next" team={team} teamLoading={list.isLoading}>
      <div className="gd-home">{children}</div>
    </RallyPage>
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
    <RallyPage title="Next" team={team}>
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
    </RallyPage>
  );
}

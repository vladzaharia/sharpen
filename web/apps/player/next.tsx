import { useQuery } from "@tanstack/react-query";
import { lazy } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import { levelOf } from "../../../src/shell/level";
import { useSignal } from "../../offline/signal";
import { PLAYER_POLL_MS } from "../../poll";
import { Next } from "../../shell/next";
import { Styles } from "../../shell/styles";
import { Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import { homeQuery, type PlayerHome, type Read } from "./api";
import { PlayerPage, usePlayerIdentity } from "./app";
import { useGameTour } from "./game-tour";
import { trainingTeam } from "./jobs";
import { Join } from "./join";
import { HomeProvider } from "./next/context";
import { useHomeState, useKept } from "./next/data";
import styles from "./next.css?url";
import { NextBasic } from "./next-basic";
import { NextPlus } from "./next-plus";
import { GameClock } from "./shared";

/** The first page of Stride: what to do now, answered where it stands. */
export function HomePage() {
  const scope = useWorkspace();
  const { guild } = scope;
  const teamOn = moduleOn(scope, "team");
  const home = useQuery({
    ...homeQuery(guild),
    enabled: teamOn,
    refetchOnMount: "always",
    refetchInterval: (query) =>
      query.state.data?.hero ? PLAYER_POLL_MS : false,
  });
  if (!teamOn) return <PersonalHome />;
  const read = home.data?.guildId === guild ? home.data : undefined;
  return (
    <>
      <Styles href={styles} />
      {read ? (
        <GameClock value={read.serverClock}>
          <Loaded key={guild} data={read} />
        </GameClock>
      ) : home.isError ? (
        <PlayerPage title="Next" kind="bare" className="app-content">
          <Failure error={home.error} retry={() => void home.refetch()} />
        </PlayerPage>
      ) : (
        <Next jobs={undefined} render={{}} />
      )}
    </>
  );
}
const PersonalHome = lazy(async () => ({
  default: (await import("./schedule")).PersonalHome,
}));

function Loaded({ data }: { data: Read<PlayerHome> }) {
  const { data: me, preferredTeamId, failed, retry } = usePlayerIdentity();
  // Without a signal the strip says so, and the page shows no failure.
  const { on } = useSignal();
  const unread = failed && on && (
    <div className="stride-next__unread" data-head="ground">
      <Failure error={failed} retry={retry} />
    </div>
  );
  const state = useHomeState(data, me);
  const [kept] = useKept();
  const { hero, stream } = state.data;
  const ask = stream.find((item) => item.kind === "ask");
  const row = hero?.game ?? ask?.ask.game;
  useGameTour({
    row,
    hero,
    me,
    now: state.now,
    ask: hero ? undefined : ask?.ask,
    roster: !!hero,
    late: hero?.stage === "day",
    home: true,
  });
  // Somebody the club does not know yet, or without a team, has something else to do first,
  // once they have read how their last invitation ended.
  if (
    !row &&
    !stream.length &&
    !Object.keys(kept).length &&
    (me ? !me.registered || !me.teams.length : !data.teams.length)
  )
    return (
      <HomeProvider value={state}>
        {unread}
        <Join teams={data.teams} />
      </HomeProvider>
    );
  const next = stream
    .flatMap((item) => ("game" in item ? [item.game] : []))
    .sort((a, b) => a.startsAt - b.startsAt);
  const team = trainingTeam(me, data.teams, [
    preferredTeamId,
    hero?.game.teamId,
    ...next.map(({ teamId }) => teamId),
  ]);
  const goalie = me?.kind === "goalie";
  return (
    <HomeProvider value={state}>
      {unread}
      {team && me?.personId && levelOf(team) === "plus" ? (
        <NextPlus team={team.id} person={me.personId} goalie={goalie} />
      ) : (
        <NextBasic team={team?.id} goalie={goalie} />
      )}
    </HomeProvider>
  );
}

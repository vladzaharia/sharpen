import { useQuery } from "@tanstack/react-query";
import { lazy, useEffect, useState } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import { levelOf } from "../../../src/shell/level";
import { useSignal } from "../../offline/signal";
import { PLAYER_POLL_MS } from "../../poll";
import { Failed } from "../../shell/failed";
import { rememberedFor } from "../../shell/memory";
import { Next } from "../../shell/next";
import { Styles } from "../../shell/styles";
import { News } from "../../tour/news";
import { Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import { STRIDE_TEAM } from "../device/privacy";
import { homeQuery, type PlayerHome, type Read } from "./api";
import { usePlayerIdentity } from "./app";
import { strideJobs, trainingTeam } from "./jobs";
import { Join } from "./join";
import { HomeProvider } from "./next/context";
import { useHomeState, useKept } from "./next/data";
import {
  drawnTraining,
  type Training,
  trainingOf,
  useOpening,
} from "./next/opening";
import { useSeenFilm } from "./next/seen";
import { StrideNext } from "./next/stage";
import styles from "./next.css?url";
import { useDrillLast } from "./next-basic";
import { useFilmLast } from "./next-plus";
import { GameClock } from "./shared";

/** The first page of Stride: what to do now, answered where it stands. */
export function HomePage() {
  const scope = useWorkspace();
  if (!moduleOn(scope, "team")) return <PersonalHome />;
  return <TeamHome key={scope.guild} />;
}
const PersonalHome = lazy(async () => ({
  default: (await import("./schedule")).PersonalHome,
}));

function TeamHome() {
  const { guild } = useWorkspace();
  const home = useQuery({
    ...homeQuery(guild),
    refetchOnMount: "always",
    refetchInterval: (query) =>
      query.state.data?.hero ? PLAYER_POLL_MS : false,
  });
  const read = home.data?.guildId === guild ? home.data : undefined;
  // Asked here, before Home is in, so that the reads run side by side.
  const training = useTraining(read);
  return (
    <>
      <Styles href={styles} />
      {read ? (
        <GameClock value={read.serverClock}>
          <Loaded data={read} {...training} />
        </GameClock>
      ) : home.isError || home.isPaused ? (
        <Failed
          scene="unread"
          what="your games"
          error={home.error}
          retry={() => void home.refetch()}
          // A read that waits for the network was never asked.
          online={home.isPaused ? false : undefined}
        />
      ) : (
        <Next jobs={undefined} render={{}} />
      )}
    </>
  );
}

type Asked = { team: string; plus: boolean };
/** One person's, so that nobody's first read asks for an earlier person's team. */
const asked = () => `${STRIDE_TEAM}${rememberedFor()}`;

/** The team of the last visit, kept on the device so that its training is asked with Home. */
function recall(): Asked | undefined {
  try {
    return JSON.parse(localStorage.getItem(asked()) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

function remember(team: Asked | undefined) {
  try {
    if (team) localStorage.setItem(asked(), JSON.stringify(team));
    else localStorage.removeItem(asked());
  } catch {
    // A device that keeps nothing asks a little later.
  }
}

function useTraining(data: Read<PlayerHome> | undefined) {
  const { data: me, preferredTeamId } = usePlayerIdentity();
  const [before] = useState(recall);
  const next = (data?.stream ?? [])
    .flatMap((item) => ("game" in item ? [item.game] : []))
    .sort((a, b) => a.startsAt - b.startsAt);
  const own =
    data &&
    trainingTeam(me, data.teams, [
      preferredTeamId,
      data.hero?.game.teamId,
      ...next.map(({ teamId }) => teamId),
    ]);
  const known = !!(data && me);
  const id = own?.id;
  const plus = !!own && levelOf(own) === "plus";
  useEffect(() => {
    if (known) remember(id ? { team: id, plus } : undefined);
  }, [known, id, plus]);
  const team = known ? id : before?.team;
  const full = known ? plus : !!before?.plus;
  const goalie = me?.kind === "goalie";
  const film = useFilmLast(full ? team : undefined, me?.personId ?? "", goalie);
  const drill = useDrillLast(team, goalie, full);
  const seen = useSeenFilm(team) !== null;
  return { film, drill, team, seen };
}

function Loaded({
  data,
  film,
  drill,
  team,
  seen,
}: {
  data: Read<PlayerHome>;
  film: Training;
  drill: Training;
  team: string | undefined;
  seen: boolean;
}) {
  const { data: me, isLoading, failed, retry } = usePlayerIdentity();
  const { guild } = useWorkspace();
  // Without a signal the strip says so, and the page shows no failure.
  const { on } = useSignal();
  const state = useHomeState(data, me);
  const [kept] = useKept();
  const { hero, stream } = state.data;
  const busy = strideJobs(state.data, kept, state.now).length > 0;
  // Somebody the club does not know yet, or without a team, has something else to do first,
  // once they have read how their last invitation ended.
  const join =
    !hero &&
    !stream.length &&
    !Object.keys(kept).length &&
    (me ? !me.registered || !me.teams.length : !data.teams.length);
  // Registering ends with the sweater: the page under it goes on once that is closed.
  const [registering, setRegistering] = useState(false);
  const person = !!me || !isLoading;
  const made = useOpening({
    person,
    join: join || registering,
    busy,
    training: !on || (person && !me) ? null : trainingOf(film, drill),
  });
  if (!made) return <Next jobs={undefined} render={{}} />;
  return (
    <HomeProvider value={state}>
      {person && failed && on && (
        <div className="stride-next__unread" data-head="ground">
          <Failure error={failed} retry={retry} />
        </div>
      )}
      {made.person && (join || registering) ? (
        <Join
          teams={data.teams}
          registering={registering}
          register={setRegistering}
        />
      ) : (
        <>
          <StrideNext
            last={drawnTraining(made.training, film, drill, team, seen)}
          />
          <News app="stride" guild={guild} />
        </>
      )}
    </HomeProvider>
  );
}

import { Block } from "../../../packages/ui/src";
import { useCurrentFilmAccess } from "../hone/entry";
import { lastJob } from "./jobs";
import { type LastOf, StrideNext } from "./next/stage";
import { FilmBody, filmLook, latestFilm } from "./next/training";
import { NextBasic } from "./next-basic";

/** Next of a team with Hone+: its latest film waits last. Before there is film, the drill does. */
export function NextPlus({
  team,
  person,
  goalie,
}: {
  team: string;
  person: string;
  goalie: boolean;
}) {
  const data = useCurrentFilmAccess(team, false);
  const film = latestFilm(data, person, goalie);
  if (!film)
    return <NextBasic team={team} goalie={goalie} wait={data === undefined} />;
  const last: LastOf = {
    job: lastJob("film", team),
    draw: (job, turn) => (
      <Block key={job.id} id={job.id} {...filmLook(film)}>
        <FilmBody film={film} turn={turn} />
      </Block>
    ),
  };
  return <StrideNext last={last} />;
}

import { Block } from "../../../packages/ui/src";
import { useCurrentFilmAccess } from "../hone/entry";
import { lastJob } from "./jobs";
import type { Training } from "./next/opening";
import { FilmBody, filmLook, latestFilm } from "./next/training";

/** What waits last in Next of a team with Hone+: its latest film. Before there is film, the drill does. */
export function useFilmLast(
  team: string | undefined,
  person: string,
  goalie: boolean,
): Training {
  const data = useCurrentFilmAccess(team, false);
  if (!team) return null;
  if (data === undefined) return undefined;
  const film = latestFilm(data, person, goalie);
  if (!film) return null;
  return {
    job: lastJob("film", team),
    draw: (job, turn) => (
      <Block key={job.id} id={job.id} {...filmLook(film)}>
        <FilmBody film={film} turn={turn} />
      </Block>
    ),
  };
}

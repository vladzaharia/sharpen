import { Block } from "../../../packages/ui/src";
import { useCurrentFilmAccess } from "../hone/entry";
import { lastJob } from "./jobs";
import type { LastOf } from "./next/stage";
import { FilmBody, filmLook, latestFilm } from "./next/training";

/** What waits last in Next of a team with Hone+: its latest film. Before there is film, the drill does. */
export function useFilmLast(
  team: string | undefined,
  person: string,
  goalie: boolean,
): LastOf | undefined {
  const data = useCurrentFilmAccess(team, false);
  const film = team ? latestFilm(data, person, goalie) : undefined;
  if (!team || !film) return undefined;
  return {
    job: lastJob("film", team),
    draw: (job, turn) => (
      <Block key={job.id} id={job.id} {...filmLook(film)}>
        <FilmBody film={film} turn={turn} />
      </Block>
    ),
  };
}

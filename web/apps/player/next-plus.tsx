import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { Block } from "../../../packages/ui/src";
import { ApiError } from "../../client";
import { useWorkspace } from "../../workspace";
import { honeQuery } from "../hone/data";
import { useCurrentFilmAccess } from "../hone/entry";
import { lastJob } from "./jobs";
import type { Training } from "./next/opening";
import { useSeenFilm } from "./next/seen";
import { FilmBody, filmLook, latestFilm } from "./next/training";

/** What waits last in Next of a team with Hone+: its latest film. Before there is film, and once it is marked seen, the drill does. */
export function useFilmLast(
  team: string | undefined,
  person: string,
  goalie: boolean,
): Training {
  const { guild } = useWorkspace();
  const data = useCurrentFilmAccess(team, false);
  // The same read, only watched: why it gave nothing.
  const { error } = useQuery({
    ...honeQuery(guild, team ?? "", false),
    enabled: false,
  });
  const kept = useRef<{ film: Training; date: string }>(null);
  const seen = useSeenFilm(team);
  if (!team) return null;
  if (data === undefined) return undefined;
  // A read that only failed takes nothing back: refused access and a lost Hone+ do.
  if (!data && error && !refused(error))
    return kept.current?.film?.job.team === team && kept.current.date !== seen
      ? kept.current.film
      : null;
  const film = latestFilm(data, person, goalie);
  if (!film || film.session.date === seen) {
    kept.current = null;
    return null;
  }
  kept.current = {
    date: film.session.date,
    film: {
      job: lastJob("film", team),
      draw: (job, turn) => (
        <Block key={job.id} id={job.id} {...filmLook(film)}>
          <FilmBody film={film} turn={turn} />
        </Block>
      ),
    },
  };
  return kept.current.film;
}

const refused = (error: Error) =>
  error instanceof ApiError &&
  !error.foreign &&
  [401, 403, 404].includes(error.status);

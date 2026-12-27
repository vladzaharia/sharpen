import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Group } from "../../../packages/ui/src";
import plus from "../../apps/hone/film/plus.css?url";
import { PlusMark } from "../../apps/hone/mark";
import mark from "../../apps/hone/mark.css?url";
import { ApiError, get, workspaceKey } from "../../client";
import { read } from "../../offline/read";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { AllFigures } from "./figure-list";
import { type FiguresAnswer, inSide, pickSix } from "./figures";
import figures from "./figures.css?url";
import film from "./film.css?url";

/** What a page's own answer says ahead of the figures. Absent where there are no season figures. */
export type OnFilm = { onFilm?: number };

export type SeasonAnswer = FiguresAnswer & {
  /** The games on film the figures are counted over. */
  games: number;
};

/** A season of a player's or a team's figures. Never kept on the phone. */
const seasonFiguresQuery = (
  app: "player" | "gameday",
  guild: string,
  values: { team: string; person?: string; season?: string },
) =>
  read({
    queryKey: [...workspaceKey(guild), "film-season", app, values],
    keep: "never",
    queryFn: ({ signal }) =>
      get<SeasonAnswer>(`/api/${app}/hone/figures/season`, {
        guild,
        values,
        signal,
      }),
  });

/** The six places kept while the figures are on their way. */
const PLACES = ["a", "b", "c", "d", "e", "f"];

/**
 * "From film". The page's answer counts the games on film: with two or more the section stands at once, with a
 * place for each figure, and otherwise it is not asked for. Whether the reader may see the figures is the server's
 * to say, and an answer without two games of them takes the section away.
 */
export function FilmSeason({
  app,
  about,
  guild,
  team,
  person,
  season,
  onFilm = 0,
  waiting,
}: {
  app: "player" | "gameday";
  /** An answer about anybody else is not shown. */
  about: "player" | "team";
  guild: string;
  team: string;
  /** Somebody else's, for a Captain. */
  person?: string;
  /** None is the current one. */
  season?: string;
  /** The games on film, as the page's answer counts them. */
  onFilm?: number;
  /** The page still shows another season: the place is held and nothing asked. */
  waiting?: boolean;
}) {
  const held = onFilm >= 2;
  const query = useQuery({
    ...seasonFiguresQuery(app, guild, {
      team,
      ...(person && { person }),
      ...(season && { season }),
    }),
    // No place free on the server is no failure yet: the places stay and it is asked again when the server says.
    retry: (failed, error) =>
      error instanceof ApiError && error.status === 503 && failed < 3,
    retryDelay: (_, error) => (error as ApiError).retryAfter ?? 10_000,
    enabled: held && !waiting,
  });
  const { data } = query;
  // What comes after the place was drawn fades in.
  const [late] = useState(!data);
  const [open, setOpen] = useState(false);
  const counted =
    held &&
    !waiting &&
    !query.isError &&
    data?.about === about &&
    data.games >= 2
      ? data
      : undefined;
  const picked = counted && pickSix(counted, true);
  const six = picked?.six ?? [];
  // Without a signal nothing is on its way, and figures are never kept.
  const coming =
    held && (waiting || (!data && !query.isError && !query.isPaused));
  const games = counted?.games ?? onFilm;
  return (
    <>
      {/* Asked for before the answer is there, so it never holds up the page when it comes. */}
      <Styles href={mark} />
      <Styles href={plus} />
      <Styles href={figures} />
      <Styles href={film} />
      {(coming || six.length > 0) && (
        <Group
          className="parts-film"
          aria-label="From film"
          data-late={late || undefined}
          // Somebody else's stands at the side, where only two fit a row.
          data-beside={person ? true : undefined}
          name={
            <>
              From film <PlusMark size="0.7em" label="Hone+" />
            </>
          }
          // Another season's count is not this one's.
          fact={
            waiting
              ? "\u00a0"
              : `${games} ${games === 1 ? "game" : "games"} on film`
          }
        >
          {coming ? (
            <div className="parts-film__open" aria-busy="true">
              <span className="parts-film__six" aria-hidden="true">
                {PLACES.map((place) => (
                  <span key={place}>
                    <small>{"\u00a0"}</small>
                    <b>{"\u00a0"}</b>
                  </span>
                ))}
              </span>
              <ChevronRight aria-hidden="true" />
            </div>
          ) : (
            <button
              type="button"
              className="parts-film__open"
              aria-haspopup="dialog"
              onClick={() => setOpen(true)}
            >
              <span className="parts-film__six">
                {six.map((figure) => (
                  <span key={figure.id}>
                    {/* The tile has the short name; "All figures" says by dot. */}
                    <small>
                      {figure.id === "faceoffs" ? "Faceoffs" : figure.name}
                    </small>
                    <b>{figure.text}</b>
                  </span>
                ))}
              </span>
              <span className="sr-only">All figures</span>
              <ChevronRight aria-hidden="true" />
            </button>
          )}
        </Group>
      )}
      {open && six.length > 0 && (
        <Task title="All figures" paint="plus" onClose={() => setOpen(false)}>
          <AllFigures
            // The six with the single figures, then the groups.
            figures={[
              ...six.filter((figure) => !figure.counts),
              ...inSide(picked),
            ].map((figure) =>
              // Over a season the spread is of games, and says so.
              figure.range
                ? { ...figure, range: `In each game: ${figure.range}` }
                : figure,
            )}
          />
        </Task>
      )}
    </>
  );
}

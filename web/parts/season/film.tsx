import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Group } from "../../../packages/ui/src";
import plus from "../../apps/hone/film/plus.css?url";
import { PlusMark } from "../../apps/hone/mark";
import mark from "../../apps/hone/mark.css?url";
import { get, workspaceKey } from "../../client";
import { read } from "../../offline/read";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { AllFigures } from "./figure-list";
import { type FiguresAnswer, inSide, pickSix } from "./figures";
import figures from "./figures.css?url";
import film from "./film.css?url";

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

/**
 * "From film": nothing at all until there are two games on film to count, so it has no empty, waiting or failed
 * state of its own. Whether the reader may see the figures is the server's to say.
 */
export function FilmSeason({
  app,
  about,
  guild,
  team,
  person,
  season,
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
}) {
  const query = useQuery({
    ...seasonFiguresQuery(app, guild, {
      team,
      ...(person && { person }),
      ...(season && { season }),
    }),
    retry: false,
  });
  const { data } = query;
  // What comes after the page was drawn fades in.
  const [late] = useState(!data);
  const [open, setOpen] = useState(false);
  const counted =
    !query.isError && data?.about === about && data.games >= 2
      ? data
      : undefined;
  const picked = counted && pickSix(counted);
  const six = picked?.six ?? [];
  return (
    <>
      {/* Asked for before the answer is there, so it never holds up the page when it comes. */}
      <Styles href={mark} />
      <Styles href={plus} />
      <Styles href={figures} />
      <Styles href={film} />
      {counted && six.length > 0 && (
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
          fact={`${counted.games} ${counted.games === 1 ? "game" : "games"} on film`}
        >
          <button
            type="button"
            className="parts-film__open"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            <span className="parts-film__six">
              {six.map((figure) => (
                <span key={figure.id}>
                  <small>{figure.name}</small>
                  <b data-missing={figure.value === null || undefined}>
                    {figure.text}
                  </b>
                </span>
              ))}
            </span>
            <span className="sr-only">All figures</span>
            <ChevronRight aria-hidden="true" />
          </button>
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

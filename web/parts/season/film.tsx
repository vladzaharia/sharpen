import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Group } from "../../../packages/ui/src";
import plus from "../../apps/hone/film/plus.css?url";
import { PlusMark } from "../../apps/hone/mark";
import mark from "../../apps/hone/mark.css?url";
import { get, workspaceKey } from "../../client";
import { read } from "../../offline/read";
import { Styles } from "../../shell/styles";
import { FigureTiles } from "./figure-tiles";
import { type FiguresAnswer, pickSix } from "./figures";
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
  const counted =
    !query.isError && data?.about === about && data.games >= 2
      ? data
      : undefined;
  // Nothing opens moments here.
  const shown =
    counted &&
    pickSix({
      about: counted.about,
      figures: counted.figures.map(({ moments: _, ...figure }) => figure),
    });
  return (
    <>
      {/* Asked for before the answer is there, so it never holds up the page when it comes. */}
      <Styles href={mark} />
      <Styles href={plus} />
      <Styles href={figures} />
      <Styles href={film} />
      {counted && shown && shown.six.length > 0 && (
        <Group
          className="parts-film parts-figures"
          aria-label="From film"
          data-late={late || undefined}
          name={
            <>
              From film <PlusMark size="0.7em" label="Hone+" />
            </>
          }
          fact={`${counted.games} ${counted.games === 1 ? "game" : "games"} on film`}
        >
          <FigureTiles six={shown.six} rest={shown.rest} />
        </Group>
      )}
    </>
  );
}

import { ChevronDown } from "lucide-react";
import { Menu, MenuItem } from "../../../packages/ui/src";

type Season = { id: string; name: string };
const ALL: Season = { id: "", name: "All seasons" };

/** The seasons of results that start with the one being played. Teams in different leagues
 * have no common name for it. */
export const playedSeasons = (
  seasons: Season[],
  apart: boolean,
  all: string,
): Season[] =>
  seasons.length
    ? [
        ...(apart ? [{ id: "", name: "This season" }] : []),
        ...seasons,
        { ...ALL, id: all },
      ]
    : [];

/** A season list, newest first, in which the one being played is called so. */
export const thisNamed = (seasons: Season[]): Season[] =>
  seasons.map((season, i) => (i ? season : { ...season, name: "This season" }));

/** The pages of a season that both apps have. */
export const SEASON_VIEWS: {
  value: "results" | "leaders" | "team";
  label: string;
}[] = [
  { value: "results", label: "Results" },
  { value: "leaders", label: "Leaders" },
  { value: "team", label: "Team" },
];

/** The season shown: its name, and a menu once there is another. */
export function SeasonPick({
  seasons,
  all,
  season = ALL.id,
  onPick,
  label = "Season",
}: {
  seasons: Season[];
  /** They can stand together. */
  all: boolean;
  season?: string;
  onPick: (season?: string) => void;
  /** What is chosen, where it is not a season. */
  label?: string;
}) {
  if (!seasons.length) return null;
  const word = <span className="sr-only">{label}, </span>;
  if (!all && seasons.length === 1)
    return (
      <p className="calendar-results__season">
        {word}
        <span>{seasons[0]?.name}</span>
      </p>
    );
  const names = all ? [ALL, ...seasons] : seasons;
  return (
    <Menu
      label={label}
      align="start"
      trigger={
        <button type="button" className="calendar-results__season">
          {word}
          <span>{names.find(({ id }) => id === season)?.name}</span>
          <ChevronDown aria-hidden />
        </button>
      }
    >
      {names.map(({ id, name }) => (
        <MenuItem key={id} onClick={() => onPick(id || undefined)}>
          {name}
        </MenuItem>
      ))}
    </Menu>
  );
}

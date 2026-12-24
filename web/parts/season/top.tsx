import { ChevronDown, TriangleAlert } from "lucide-react";
import { Menu, MenuItem } from "../../../packages/ui/src";

type Season = { id: string; name: string };
const ALL: Season = { id: "", name: "All seasons" };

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
}: {
  seasons: Season[];
  /** They can stand together. */
  all: boolean;
  season?: string;
  onPick: (season?: string) => void;
}) {
  if (!seasons.length) return null;
  const word = <span className="sr-only">Season, </span>;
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
      label="Season"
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

/** The strip across the field when a read failed. What was read before stays. */
export function FailedStrip({
  retry,
  words = "Couldn’t load your season.",
}: {
  retry: () => void;
  words?: string;
}) {
  return (
    <div className="stride-season__trouble" role="alert">
      <TriangleAlert aria-hidden />
      <span>{words}</span>
      <button type="button" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

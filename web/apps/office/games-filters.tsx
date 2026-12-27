import { SearchField, SelectField, Toggle } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { NO_GOALIE, UPCOMING } from "../../../src/copy";
import type { Search } from "../../router";
import type { GamesView } from "./games-list";

/** Find, coming up or played, the season, and a chip for each team. */
export function GameFilters({
  data,
  text,
  onText,
  upcoming,
  team,
  season,
  chooseSeason,
  counts,
  lacking,
  goalie,
  busy,
  apply,
}: {
  data: GamesView;
  text: string;
  onText: (text: string) => void;
  upcoming: boolean;
  team: string;
  season: string;
  chooseSeason: boolean;
  /** How many games a team has here, when the whole list is at hand. */
  counts?: ReadonlyMap<string, number>;
  /** Games coming up with nobody in net, counted like the team chips. */
  lacking?: number;
  goalie?: boolean;
  busy: boolean;
  apply: (changes: Search) => void;
}) {
  const chips = data.teams.length > 1 && data.teams.length < 4;
  const select = data.teams.length > 3;
  const short = upcoming && (goalie || Boolean(lacking));
  return (
    <div className="office-games__filters" aria-busy={busy || undefined}>
      <SearchField
        label="Find a game"
        hideLabel
        placeholder="Find a game"
        value={text}
        onChange={(event) => onText(event.currentTarget.value)}
      />
      <div className="office-games__when">
        <div data-tour="office-game-dates">
          <Slab
            label="Game dates"
            views
            options={[
              { value: "upcoming", label: UPCOMING },
              { value: "past", label: "Played" },
            ]}
            value={upcoming ? "upcoming" : "past"}
            onChange={(value) =>
              apply({ range: value === "past" ? "past" : undefined })
            }
          />
        </div>
        {chooseSeason && (
          <SelectField
            label="Season"
            hideLabel
            value={season}
            empty="All seasons"
            options={data.seasons.map((item) => ({
              value: item.ref,
              label: item.name,
            }))}
            onValueChange={(next) => apply({ season: next })}
          />
        )}
        {select && (
          <SelectField
            label="Team"
            hideLabel
            value={team}
            empty="All teams"
            options={data.teams.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            onValueChange={(next) => apply({ team: next })}
          />
        )}
      </div>
      {(chips || short) && (
        <fieldset aria-label="Show" className="ui-chips__run">
          {chips &&
            [{ id: "", name: "All" }, ...data.teams].map((item) => (
              <Toggle
                key={item.id}
                pressed={team === item.id}
                onPressedChange={() => apply({ team: item.id || undefined })}
              >
                {item.name}
                {counts && <small>{counts.get(item.id) ?? 0}</small>}
              </Toggle>
            ))}
          {short && (
            <Toggle
              pressed={Boolean(goalie)}
              onPressedChange={(on) =>
                apply({ goalie: on ? "none" : undefined })
              }
            >
              {NO_GOALIE}
              <small>{lacking ?? 0}</small>
            </Toggle>
          )}
        </fieldset>
      )}
    </div>
  );
}

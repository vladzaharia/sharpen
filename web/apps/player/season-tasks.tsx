import { useState } from "react";
import { SelectField, Sweater } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { Task } from "../../shell/side";
import type { MyTeam } from "./api";
import { ALL_TEAMS } from "./preferred-team";

type Kit = Pick<MyTeam, "id" | "name"> & Partial<MyTeam>;

/** Which season, and in which sweater. */
export function PickTask({
  teams,
  team,
  seasons = [],
  season,
  onPick,
  onClose,
}: {
  teams: Kit[];
  team?: string;
  seasons?: { id: string; name: string }[];
  season?: string;
  onPick: (picked: { team?: string; season?: string }) => void;
  onClose: () => void;
}) {
  const [shown, show] = useState(season ?? seasons[0]?.id ?? "");
  const pick = (id: string) => {
    show(id);
    onPick({ team, season: id === seasons[0]?.id ? undefined : id });
  };
  const options = seasons.map(({ id, name }) => ({ value: id, label: name }));
  const several = teams.length > 1;
  const cloth = (kit?: Kit) => (
    <Sweater number={kit?.numeral ?? ""} colors={kit?.jerseyColors?.home} />
  );
  return (
    <Task
      title={
        several && seasons.length > 1
          ? "Team and season"
          : several
            ? "Team"
            : "Season"
      }
      onClose={onClose}
    >
      <div className="stride-season__stack">
        {seasons.length > 3 ? (
          <SelectField
            label="Season"
            options={options}
            value={shown}
            onValueChange={(next) => next && pick(next)}
          />
        ) : (
          seasons.length > 1 && (
            <Slab
              label="Season"
              options={options}
              value={shown}
              onChange={pick}
            />
          )
        )}
        {several && (
          <fieldset className="stride-season__closet" aria-label="Team">
            <button
              type="button"
              aria-pressed={!team}
              onClick={() => onPick({ season })}
            >
              <span data-both>
                {cloth(teams[0])}
                {cloth(teams[1])}
              </span>
              {ALL_TEAMS.name}
            </button>
            {teams.map((kit) => (
              <button
                key={kit.id}
                type="button"
                aria-pressed={kit.id === team}
                onClick={() => onPick({ team: kit.id, season })}
              >
                {cloth(kit)}
                {kit.name}
              </button>
            ))}
          </fieldset>
        )}
      </div>
    </Task>
  );
}

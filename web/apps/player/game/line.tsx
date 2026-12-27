import { Link, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  Iced,
  type IcedPlace,
  Plate,
  Segmented,
} from "../../../../packages/ui/src";
import { type RinkPosition, rinkPositionForSlot } from "../../../brand";
import { playerPaths } from "../../../routes";
import { usePageChange } from "../../../use-page-search";
import { useWorkspace } from "../../../workspace";
import type { PlayerGame } from "../api";
import { clubSearch } from "../shared";
import { Named } from "./named";
import { useView } from "./view";
import { goaliesOf, type Seat, shifts, startWords, unitName } from "./words";

type Lineup = NonNullable<PlayerGame["lineup"]>;

/** Where each sweater stands. One side of the ice that nobody wrote down is not said. */
function sided(
  seats: Seat[],
  places: RinkPosition[],
  group: string,
): { seat: Seat; position: RinkPosition; place?: string }[] {
  const free = places.filter(
    (place) =>
      !seats.some(({ slot }) => slot && rinkPositionForSlot(slot) === place),
  );
  return seats.flatMap((seat) => {
    const known = seat.slot && rinkPositionForSlot(seat.slot);
    if (known && places.includes(known)) return [{ seat, position: known }];
    const position = free.shift();
    return position ? [{ seat, position, place: group }] : [];
  });
}

/** The lineup as it was published. Lines are drawn on the ice, everybody stands in the list. */
export function LineBody({ lineup }: { lineup: Lineup }) {
  const { data } = useView();
  const change = usePageChange();
  const { line: asked } = useSearch({ strict: false });
  const rows = shifts(lineup);
  const goalies = goaliesOf(lineup);
  const on =
    rows.find(({ place }) => String(place) === String(asked)) ??
    rows.find(({ mine }) => mine) ??
    rows[0];
  const people = new Map(
    data.whoIsIn.groups.flatMap(({ rows }) =>
      rows.map((row) => [row.personId, row] as const),
    ),
  );
  const ahead = data.game.state === "scheduled";
  // Older lineups know only the line, not the side: its sweaters stand on the ice in
  // their order, and the place says no more than what is known.
  const line = on?.line ?? [];
  const five = !on?.pair && line.length > 3;
  const drawn = [
    ...(five
      ? sided(line, ["LW", "C", "RW", "LD", "RD"], "Skater")
      : sided(line, ["LW", "C", "RW"], "Forward")),
    ...sided(on?.pair ?? [], ["LD", "RD"], "Defense"),
    ...sided(goalies.slice(0, 1), ["G"], "Goalie"),
  ].map(
    ({ seat, position, place }): IcedPlace => ({
      position,
      ...(place && { place }),
      name: seat.mine ? "You" : seat.name,
      number: seat.numeral || null,
      me: seat.mine,
      ...(ahead &&
        people.get(seat.personId)?.late && { state: "late" as const }),
    }),
  );
  if (on && data.whoIsIn.gap && ahead && !goalies.length)
    drawn.push({ position: "G", name: null });
  return (
    <div className="stride-game-before__lines" data-ice={!!on || undefined}>
      {on && (
        <div className="stride-game-before__ice">
          <Iced
            under
            name={`Line ${on.place}`}
            line={drawn}
            colors={
              data.game.teamColor
                ? { primary: data.game.teamColor, secondary: "#ffffff" }
                : undefined
            }
            label={`Line ${on.place}`}
          />
        </div>
      )}
      <div className="stride-game-before__list">
        {on && rows.length > 1 && (
          <Segmented
            label="On the ice"
            hideLabel
            value={String(on.place)}
            options={rows.map(({ place }) => ({
              value: String(place),
              label: `Line ${place}`,
            }))}
            onValueChange={(line) => change({ line }, true)}
          />
        )}
        <div className="stride-game-before__units">
          {rows.map(({ place, line, pair }) => (
            <Shift key={place} on={place === on?.place}>
              {line && <Unit name={unitName(`L${place}`)} seats={line} />}
              {pair && <Unit name={unitName(`D${place}`)} seats={pair} />}
            </Shift>
          ))}
          {goalies.length > 0 && (
            <Unit
              name={goalies.length > 1 ? "Goalies" : "Goalie"}
              seats={goalies}
              goal
            />
          )}
        </div>
      </div>
    </div>
  );
}

const Shift = ({ on, children }: { on: boolean; children: ReactNode }) => (
  <div className="stride-game-before__shift" data-on={on || undefined}>
    {children}
  </div>
);

function Unit({
  name,
  seats,
  goal,
}: {
  name: string;
  seats: Seat[];
  goal?: boolean;
}) {
  const { guild } = useWorkspace();
  return (
    <section>
      <h3>{name}</h3>
      <ul>
        {seats.map(({ personId, name, numeral, mine, slot, position }) => (
          <li key={personId}>
            <Link
              className="stride-game-before__who"
              to={playerPaths.person}
              params={{ personId }}
              search={clubSearch(guild)}
              aria-current={mine || undefined}
            >
              <Plate number={numeral} name={name} me={mine} size={40} />
              <Named
                name={name}
                code={
                  goal
                    ? "G"
                    : slot
                      ? (rinkPositionForSlot(slot) ?? undefined)
                      : position
                }
              />
              {goal && startWords(slot) && <small>{startWords(slot)}</small>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

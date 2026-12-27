import type { ReactNode } from "react";
import { CapacityTicks, Empty, Group, Plate } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { APP_PLAYER, ordinal } from "../../../src/copy";
import { isSkaterSlot } from "../../../src/team/lineup-slots";
import {
  type RinkSlot,
  rinkLines,
  rinkPositionForSlot,
  TacticalRink,
} from "../../brand";
import {
  answerGroups,
  type Lineup,
  lineupGroups,
  type RosterRow,
  roleOf,
} from "../../team/game-roster";
import type { OpenGame } from "./games-list";

function Person({
  name,
  number,
  role,
  end,
  open,
}: {
  name: string;
  number?: string | null;
  role?: string | null;
  end?: ReactNode;
  /** A place nobody holds. */
  open?: boolean;
}) {
  return (
    <li data-open={open || undefined}>
      {open ? (
        <i aria-hidden className="office-game__gap" />
      ) : (
        <Plate number={number} name={name} size={36} />
      )}
      <span className="office-game__what">
        <b>{name}</b>
        {(role || end) && (
          <small>
            {end}
            {end && role && ", "}
            {role}
          </small>
        )}
      </span>
    </li>
  );
}

const personOf = (row: RosterRow) => (
  <Person
    key={row.personId}
    name={row.name}
    number={row.number}
    role={roleOf(row)}
    end={
      row.suspended ? (
        <b data-tone="danger">Suspended</b>
      ) : row.answer === "waiting" && row.place !== null ? (
        ordinal(row.place)
      ) : undefined
    }
  />
);

type Seats = OpenGame["counts"]["skaters"];
type Shown = { label: string; rows: RosterRow[]; seats: Seats | null };

/** Everyone by answer; those who are in, by the seat they take. */
export function PeopleByAnswer({ data }: { data: OpenGame }) {
  const { roster, counts } = data;
  if (roster.length === 0) return <Empty>Nobody on the roster</Empty>;
  const groups = answerGroups(roster).flatMap((group): Shown[] => {
    if (group.answer !== "in") return [{ ...group, seats: null }];
    const goalies = group.rows.filter((row) => row.position === "G");
    const skaters = group.rows.filter((row) => row.position !== "G");
    return [
      { label: "Skaters", rows: skaters, seats: counts.skaters },
      { label: "Goalies", rows: goalies, seats: counts.goalies },
    ].filter((one) => one.rows.length > 0 || one.seats.max !== null);
  });
  return groups.map(({ label, rows, seats }) => (
    <Group
      key={label}
      heading="h3"
      name={label}
      fact={
        seats && seats.max !== null
          ? `${seats.in} of ${seats.max}`
          : rows.length
      }
      className="office-game__group"
    >
      {seats && seats.max !== null && (
        <Ticks label={label} filled={seats.in} capacity={seats.max} />
      )}
      {rows.length > 0 && (
        <ul className="office-game__people" aria-label={label}>
          {rows.map(personOf)}
        </ul>
      )}
    </Group>
  ));
}

/** The seats as ticks. The count stands beside them already. */
export const Ticks = (props: {
  label: string;
  filled: number;
  capacity: number;
}) => (
  <div className="office-game__ticks" aria-hidden>
    <CapacityTicks {...props} />
  </div>
);

/** The lineup the players were told. */
export function LineupView({
  lineup,
  roster,
  choice,
  choose,
}: {
  lineup: Lineup;
  roster: readonly RosterRow[];
  choice?: string;
  choose: (line?: string) => void;
}) {
  const people = new Map(roster.map((row) => [row.personId, row]));
  const groups = lineupGroups(lineup);
  const places = groups.flatMap((group) => group.places);
  const { line, options, positions } = rinkLines(
    places.map((place) => place.slot),
    choice && choice !== "all" ? Number(choice) : undefined,
  );
  // Players who have left the team are still in the published lineup.
  const personAt = (id: string | null) =>
    id ? (people.get(id) ?? { name: APP_PLAYER, number: "" }) : null;
  const slots = places.some((place) => isSkaterSlot(place.slot))
    ? []
    : places.flatMap((place): RinkSlot[] => {
        const position = positions.get(place.slot);
        if (!position) return [];
        const player = personAt(place.personId);
        return [
          { position, name: player?.name ?? null, number: player?.number },
        ];
      });
  const full = !choice || choice === "all" || slots.length === 0;
  if (groups.length === 0) return <Empty>No lineup yet</Empty>;
  return (
    <>
      {slots.length > 0 && (
        <Slab
          label="Show line"
          views
          options={[
            { value: "all", label: "Full" },
            ...(options.length
              ? options.map((option) => ({
                  value: String(option.number),
                  label: option.label,
                }))
              : [{ value: "1", label: "Goalie" }]),
          ]}
          value={full ? "all" : options.length ? String(line) : "1"}
          onChange={(next) => choose(next === "all" ? undefined : next)}
        />
      )}
      {!full && <TacticalRink slots={slots} />}
      {groups
        .filter(
          (group) =>
            full ||
            !group.places.some((place) => rinkPositionForSlot(place.slot)),
        )
        .map((group) => (
          <Group
            key={group.key}
            heading="h3"
            name={group.title}
            className="office-game__group"
          >
            <ul className="office-game__people" aria-label={group.title}>
              {group.places.map((place) => {
                const person = personAt(place.personId);
                return (
                  <Person
                    key={place.slot}
                    open={!person}
                    name={person?.name ?? "Open"}
                    number={person?.number}
                    role={place.role === group.title ? null : place.role}
                  />
                );
              })}
            </ul>
          </Group>
        ))}
    </>
  );
}

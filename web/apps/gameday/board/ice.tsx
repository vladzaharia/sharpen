import type { CSSProperties, ReactNode } from "react";
import {
  BoardSlot,
  Iced,
  type IcedPlace,
  LineChange,
  Plate,
} from "../../../../packages/ui/src";
import { useBoardSlot } from "../../../../packages/ui/src/board";
import { ICE } from "../../../../packages/ui/src/ice";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import { firstName, markLetter } from "../day/words";
import { arrival, type Game, type Person } from "../ops";
import { type Line, type Spot, spotName } from "./model";

const INKS = { "--ice-line": ICE.blue } as CSSProperties;

type People = Map<string, Person>;
const isMe = (game: Game, person?: Person) =>
  Boolean(person?.discordId && person.discordId === game.viewer.discordId);
const lateOf = (game: Game, id?: string | null) => {
  const saved = game.answers.find((one) => one.personId === id);
  return saved?.runningLateAt ? (arrival(saved) ?? undefined) : undefined;
};

/** What the sweater says of the one in it: gone for the night, or late. */
const stateOf = (game: Game, id?: string | null) => {
  const saved = game.answers.find((one) => one.personId === id);
  if (saved?.status === "out" || saved?.status === "scratch") return "out";
  return lateOf(game, id) ? "late" : undefined;
};

/** One place of the lineup as a number, on a bench. */
export function Seat({
  game,
  people,
  slot,
  personId,
  place,
  position,
  free,
}: {
  game: Game;
  people: People;
  slot: string;
  personId: string | null;
  place: string;
  position?: string;
  /** An empty place off the ice says itself whose it is. */
  free?: string;
}) {
  const person = people.get(personId ?? "");
  const props = useBoardSlot({
    id: slot,
    name: person ? firstName(person.name) : null,
    place,
    blocked: undefined,
    pressed: undefined,
  });
  const state = person ? stateOf(game, person.id) : "open";
  return (
    <button
      {...props}
      className="rally-board__seat"
      data-pos={position}
      aria-label={`${place}, ${person ? [person.number, person.name].filter(Boolean).join(" ") : "open"}${state === "out" || state === "late" ? `, ${state}` : ""}`}
    >
      <span data-face="">
        {free ? (
          <em>{free}</em>
        ) : (
          <Plate
            number={person?.number}
            name={person?.name}
            letter={markLetter(person?.mark)}
            me={isMe(game, person)}
            position={position}
            state={state}
          />
        )}
      </span>
    </button>
  );
}

/** The line that is up, in its sweaters on whole ice. A line without positions is five numbers. */
export function LineIce({
  game,
  people,
  line,
  goalies,
  label,
  onSelect,
  children,
}: {
  game: Game;
  people: People;
  line: Line | undefined;
  goalies: Spot[];
  label: string;
  /** Outside a `Board`, which hears the press itself. */
  onSelect?: (spot: Spot) => void;
  children?: ReactNode;
}) {
  const spots = [...(line?.spots ?? []), ...goalies.slice(0, 1)];
  const colors = game.team?.jerseyColors?.home;
  const names = [...people.values()].map(({ name }) => name);
  const under = (name: string) => sweaterNameAmong(name, names);
  if (spots.some(({ at }) => !at))
    return (
      <div className="rally-board__numbers">
        {spots.map((spot) => {
          const person = people.get(spot.personId ?? "");
          return (
            <BoardSlot
              key={spot.slot}
              id={spot.slot}
              place={spotName(spot)}
              position={spot.mark}
              name={person ? under(person.name) : null}
              number={person?.number}
              letter={markLetter(person?.mark)}
              me={isMe(game, person)}
              state={stateOf(game, person?.id)}
            />
          );
        })}
      </div>
    );
  const iced = spots.flatMap((spot): IcedPlace[] => {
    const person = people.get(spot.personId ?? "");
    const letter = markLetter(person?.mark);
    return spot.at
      ? [
          {
            position: spot.at,
            name: person ? under(person.name) : null,
            number: person?.number,
            letter: letter === "C" || letter === "A" ? letter : undefined,
            state: stateOf(game, person?.id),
            me: isMe(game, person),
            place: spotName(spot),
            id: onSelect ? undefined : spot.slot,
            onSelect: onSelect && (() => onSelect(spot)),
          },
        ]
      : [];
  });
  return (
    <div className="rally-board__ice" style={INKS}>
      <LineChange id={String(line?.number ?? 0)} label={label}>
        <Iced boards line={iced} colors={colors} label={label} />
      </LineChange>
      {children}
    </div>
  );
}

/** Ice with nobody on it: its places open, or bare while lineups are off. */
export function EmptyIce({ game, bare }: { game: Game; bare?: boolean }) {
  return (
    <div
      className="rally-board__ice"
      data-bare={bare || undefined}
      style={INKS}
    >
      <Iced
        boards
        label="No lineup yet"
        colors={game.team?.jerseyColors?.home}
        line={(["LW", "C", "RW", "LD", "RD", "G"] as const).map((position) => ({
          position,
          name: null,
        }))}
      />
    </div>
  );
}

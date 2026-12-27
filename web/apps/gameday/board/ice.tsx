import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import {
  BoardSlot,
  Iced,
  type IcedPlace,
  LineChange,
  Plate,
} from "../../../../packages/ui/src";
import { useBoardSlot } from "../../../../packages/ui/src/board";
import { ICE } from "../../../../packages/ui/src/ice";
import { move } from "../../../../packages/ui/src/motion";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import { firstName, markLetter } from "../day/words";
import type { Game, Person } from "../ops";
import { type Line, type Spot, spotName } from "./model";
import { standOf } from "./stand";

const INKS = { "--ice-line": ICE.blue } as CSSProperties;

type People = Map<string, Person>;
const isMe = (game: Game, person?: Person) =>
  Boolean(person?.discordId && person.discordId === game.viewer.discordId);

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
  const stand = standOf(game, person?.id);
  const face = useRef<HTMLSpanElement>(null);
  // Somebody new in a place that was already there drops into it, as on the ice.
  const was = useRef(personId);
  useLayoutEffect(() => {
    if (personId && personId !== was.current && face.current)
      move(face.current, {}, { from: { translate: "0 -22px" }, spring: "hop" });
    was.current = personId;
  }, [personId]);
  return (
    <button
      {...props}
      className="rally-board__seat"
      data-pos={position}
      aria-label={`${place}, ${person ? [person.number, person.name].filter(Boolean).join(" ") : "open"}${person && stand.word ? `, ${stand.word.toLowerCase()}` : ""}`}
    >
      <span data-face="" ref={face}>
        {free ? (
          <em>{free}</em>
        ) : (
          <Plate
            number={person?.number}
            name={person?.name}
            letter={markLetter(person?.mark)}
            me={isMe(game, person)}
            position={position}
            state={person ? stand.state : "open"}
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
              state={standOf(game, person?.id).state}
            />
          );
        })}
      </div>
    );
  const iced = spots.flatMap((spot): IcedPlace[] => {
    const person = people.get(spot.personId ?? "");
    const letter = markLetter(person?.mark);
    const { state, gone } = standOf(game, person?.id);
    return spot.at
      ? [
          {
            position: spot.at,
            name: person ? under(person.name) : null,
            number: person?.number,
            letter: letter === "C" || letter === "A" ? letter : undefined,
            // Whom roll call missed keeps his sweater, gray, with its word under it.
            state: gone || state === "excused" ? undefined : state,
            note: gone,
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

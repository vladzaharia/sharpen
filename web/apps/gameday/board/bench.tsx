import { Repeat } from "lucide-react";
import { Plate } from "../../../../packages/ui/src";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import { NO_REPLY } from "../../../../src/copy";
import { firstName, markLetter } from "../day/words";
import type { Game, Person } from "../ops";
import { Seat } from "./ice";
import { type Line, spotName } from "./model";
import type { LineupState } from "./state";

type Off = { word: string; show: string; people: Person[] };
/** Who stands on no line, by what they answered. */
export function offOf(game: Game, it: LineupState): Off[] {
  const left = game.people.filter(({ id }) => !it.placed.has(id));
  const said = (test: (status?: string | null) => boolean) =>
    left.filter(({ id }) => test(it.answers.get(id)?.status));
  return [
    { word: NO_REPLY, show: "none", people: said((status) => !status) },
    { word: "Maybe", show: "maybe", people: said((s) => s === "maybe") },
    {
      word: "Out",
      show: "out",
      people: said((s) => s === "out" || s === "scratch"),
    },
  ].filter(({ people }) => people.length);
}

/** A line that waits: a press on its name puts it on the ice. */
export function LineBench({
  game,
  it,
  line,
  spare,
  onUp,
}: {
  game: Game;
  it: LineupState;
  line: Line;
  /** Beside the list, the spares wait at the end of this bench. */
  spare: boolean;
  onUp: () => void;
}) {
  return (
    <div className="rally-board__bench" data-night="" key={line.number}>
      <button type="button" className="rally-board__go" onClick={onUp}>
        <Repeat aria-hidden />
        {line.name}
      </button>
      <div className="rally-board__seats">
        {line.spots.map((spot) => (
          <Seat
            key={spot.slot}
            game={game}
            people={it.people}
            slot={spot.slot}
            personId={spot.personId}
            place={spotName(spot)}
            position={spot.mark}
          />
        ))}
      </div>
      {spare && <Loose game={game} it={it} word="Spare" />}
    </div>
  );
}

const GROUPS = {
  Spare: { rows: "spares", empty: "spare" },
  Scratch: { rows: "scratched", empty: "scratch" },
  "Not placed": { rows: "unplaced", empty: null },
} as const;
/** Players the lineup knows who stand on no line; an empty group is still a place to put one. */
function Loose({
  game,
  it,
  word,
}: {
  game: Game;
  it: LineupState;
  word: keyof typeof GROUPS;
}) {
  const { rows: key, empty } = GROUPS[word];
  const rows = it.board[key].filter(({ personId }) => personId);
  if (!rows.length && !(empty === "spare" && it.movable && it.roster))
    return null;
  return (
    <span className="rally-board__who">
      {rows.length > 0 && <b>{word}</b>}
      {rows.map((row) => (
        <Seat
          key={row.slot}
          game={game}
          people={it.people}
          slot={row.slot}
          personId={row.personId}
          place={word}
        />
      ))}
      {!rows.length && empty && (
        <Seat
          game={game}
          people={it.people}
          slot={empty}
          personId={null}
          place={word}
          free={word}
        />
      )}
    </span>
  );
}

const SHOWN = 2;
export function RestBench({
  game,
  it,
  onPick,
  onAll,
}: {
  game: Game;
  it: LineupState;
  onPick: (person: Person) => void;
  onAll: (show: string) => void;
}) {
  const off = offOf(game, it);
  return (
    <div className="rally-board__bench rally-board__bench--rest" data-night="">
      <span className="rally-board__sign">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M3 4h18M3 9h18M2 14.5h20M5.5 4v10.5M18.5 4v10.5M5.5 14.5V21M18.5 14.5V21" />
        </svg>
      </span>
      <div className="rally-board__rest">
        <Loose game={game} it={it} word="Spare" />
        <Loose game={game} it={it} word="Not placed" />
        <Loose game={game} it={it} word="Scratch" />
        {off.map(({ word, show, people }) => {
          const shown = people.length > SHOWN ? 1 : SHOWN;
          return (
            <span className="rally-board__who" key={word}>
              <b>
                {word} {people.length}
              </b>
              {people.slice(0, shown).map((person) => (
                <button
                  type="button"
                  className="rally-board__seat"
                  key={person.id}
                  aria-label={`${word}, ${[person.number, person.name].filter(Boolean).join(" ")}`}
                  onClick={() => onPick(person)}
                >
                  <Plate
                    number={person.number}
                    name={person.name}
                    letter={markLetter(person.mark)}
                    state={word === "Out" ? "out" : undefined}
                  />
                  {people.length === 1 && (
                    <small>
                      {sweaterNameAmong(
                        person.name,
                        game.people.map(({ name }) => name),
                      )}
                    </small>
                  )}
                </button>
              ))}
              {people.length > shown && (
                <button
                  type="button"
                  className="rally-board__seat rally-board__more"
                  aria-label={`${word}, ${people.length}: ${people.map(({ name }) => firstName(name)).join(", ")}`}
                  onClick={() => onAll(show)}
                >
                  +{people.length - shown}
                </button>
              )}
            </span>
          );
        })}
      </div>
    </div>
  );
}

import {
  Board,
  type BoardPlace,
  type BoardProps,
  Sweater,
} from "../../../../packages/ui/src";
import { placeWords, useBoardSlot } from "../../../../packages/ui/src/board";
import { fewOn } from "../marks";
import { useDay } from "./context";

/** Somebody's own sweater, as a place of the board. */
function SweaterSlot(place: BoardPlace) {
  const { home } = useDay();
  const slot = useBoardSlot(place);
  return (
    <button
      {...slot}
      className="ui-board__slot rally-day__few-slot"
      aria-label={placeWords(place)}
    >
      <Sweater
        side="back"
        number={place.number}
        name={place.name ?? ""}
        letter={place.letter === "G" ? undefined : place.letter}
        colors={home.team.jerseyColors?.home}
      />
      {place.letter === "G" && (
        <span className="rally-day__few-goalie" aria-hidden="true">
          G
        </span>
      )}
    </button>
  );
}

/** Four or fewer stand there in their sweaters, more as plates that grow with the room. */
export function FewBoard({
  places,
  ...props
}: Omit<BoardProps, "lines" | "children" | "size"> & {
  places: readonly BoardPlace[];
}) {
  const few = fewOn(places.length);
  return few === "4" ? (
    <div className="rally-day__few" data-count={places.length}>
      <Board size="big" {...props}>
        {places.map((place) => (
          <SweaterSlot key={place.id} {...place} />
        ))}
      </Board>
    </div>
  ) : (
    <div className="rally-day__few rally-day__grown" data-few={few}>
      <Board size="big" {...props} lines={[{ places }]} />
    </div>
  );
}

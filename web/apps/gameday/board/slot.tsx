import { useSearch } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { ListRow, Plate, RowList } from "../../../../packages/ui/src";
import { FIND_SUB, findWho } from "../../../../src/copy";
import { onIce, sameSpot } from "../../../../src/team/lineup-slots";
import { SideLink } from "../../../shell/area";
import { Task } from "../../../shell/side";
import { Empty } from "../../../ui";
import { type LineupGroup, slotTitle } from "../lineup-model";
import type { Game, Person } from "../ops";
import { findSubSide } from "../side-paths";
import { boardOf, placeWords } from "./model";

/** Who may stand in an open place: a press puts him there. */
export function FillSlot({
  game,
  fill,
  lineup,
  people,
  move,
  onClose,
}: {
  game: Game;
  fill: string;
  lineup: LineupGroup[];
  people: Map<string, Person>;
  move?: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const _scope = useSearch({ strict: false });
  const board = boardOf(lineup);
  const spot = [
    ...board.goalies,
    ...board.lines.flatMap(({ spots }) => spots),
  ].find(({ slot }) => sameSpot(slot, fill));
  const words = spot && placeWords(spot);
  const from = lineup
    .flatMap(({ rows }) => rows)
    .filter((row) => row.personId && !onIce(row.slot));
  const goalie = fill.startsWith("G");
  return (
    <Task
      title={words ? `${words.place} is open` : "Spare"}
      fact={words?.line || undefined}
      onClose={onClose}
      footer={
        spot && (
          <SideLink
            className="button button--primary"
            side={findSubSide(
              game.id,
              goalie ? "goalie" : "skater",
              spot.position,
            )}
          >
            <UserPlus aria-hidden />
            {goalie ? findWho("goalie", null) : FIND_SUB}
          </SideLink>
        )
      }
    >
      {move &&
        (from.length ? (
          <RowList label="Move in" cells={{ lead: true }}>
            {from.map((row) => {
              const person = people.get(row.personId ?? "");
              return (
                <ListRow
                  key={row.slot}
                  item={row.slot}
                  lead={<Plate number={person?.number} />}
                  name={person?.name ?? ""}
                  meta={slotTitle(row.slot)}
                  open={
                    <button
                      type="button"
                      onClick={() => {
                        move(row.slot, fill);
                        onClose();
                      }}
                    />
                  }
                />
              );
            })}
          </RowList>
        ) : (
          <Empty>Nobody to move in</Empty>
        ))}
    </Task>
  );
}

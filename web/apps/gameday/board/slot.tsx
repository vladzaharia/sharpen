import { Link, useSearch } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { ListRow, Plate, RowList } from "../../../../packages/ui/src";
import { FIND_SUB, findWho } from "../../../../src/copy";
import { onIce, sameSpot } from "../../../../src/team/lineup-slots";
import { Task } from "../../../shell/side";
import { Empty } from "../../../ui";
import { scopedSearch } from "../../../workspace";
import { type LineupGroup, slotTitle } from "../lineup-model";
import type { Game, Person } from "../ops";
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
  const scope = useSearch({ strict: false });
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
          <Link
            className="button button--primary"
            to="/apps/gameday/team/$view"
            params={{ view: "find-sub" }}
            search={scopedSearch(scope, game.guildId, {
              team: game.teamId,
              game: game.id,
              kind: goalie ? "goalie" : "skater",
              position: spot.position ?? "",
            })}
          >
            <UserPlus aria-hidden />
            {goalie ? findWho("goalie", null) : FIND_SUB}
          </Link>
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

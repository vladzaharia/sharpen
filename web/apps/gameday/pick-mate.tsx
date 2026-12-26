import { Plus } from "lucide-react";
import { useState } from "react";
import { ListRow, Plate, RowList, SearchField } from "../../../packages/ui/src";
import { POSITION_NAMES } from "../../../src/copy";
import { Empty } from "../../ui";
import type { Mate } from "./sub-queue";

/** Somebody of the server by name or number. */
export function PickMate({
  people,
  label,
  onPick,
}: {
  people: readonly Mate[];
  label: string;
  onPick: (who: Mate) => void;
}) {
  const [text, setText] = useState("");
  const query = text.trim().toLowerCase();
  const found = people.filter(
    (who) =>
      !query ||
      who.name.toLowerCase().includes(query) ||
      who.numeral === query.replace("#", ""),
  );
  return (
    <div className="gd-pick">
      <SearchField
        label="Name or number"
        hideLabel
        placeholder="Name or number"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {found.length === 0 ? (
        <Empty>
          {people.length ? "No players match" : "No players available"}
        </Empty>
      ) : (
        <RowList label={label} cells={{ lead: true, fact: true }}>
          {found.map((who) => (
            <ListRow
              key={who.personId}
              item={who.personId}
              lead={<Plate number={who.numeral} />}
              name={who.name}
              meta={
                POSITION_NAMES[who.positions[0] as keyof typeof POSITION_NAMES]
              }
              fact={<Plus size={18} aria-hidden />}
              open={<button type="button" onClick={() => onPick(who)} />}
            />
          ))}
        </RowList>
      )}
    </div>
  );
}

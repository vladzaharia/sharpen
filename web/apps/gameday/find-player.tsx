import { useState } from "react";
import { SearchField } from "../../../packages/ui/src";
import { wearOf } from "../../../packages/ui/src/wear";
import { Empty, Sheet } from "../../ui";
import { type effectiveMarks, markWord, type RollRow } from "./ops";
import { Jersey } from "./parts";

export function FindPlayer({
  rows,
  marks,
  onClose,
  onPick,
}: {
  rows: RollRow[];
  marks: ReturnType<typeof effectiveMarks>;
  onClose: () => void;
  onPick: (row: RollRow) => void;
}) {
  const [text, setText] = useState("");
  const query = text.trim().toLowerCase();
  const seen = new Set<string>();
  const found = rows.filter((row) => {
    if (seen.has(row.person.id)) return false;
    seen.add(row.person.id);
    return (
      !query ||
      row.person.name.toLowerCase().includes(query) ||
      (row.person.number ?? "") === query.replace("#", "")
    );
  });
  return (
    <Sheet title="Find player" onClose={onClose}>
      <SearchField
        label="Name or number"
        hideLabel
        placeholder="Name or number"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {found.length === 0 ? (
        <Empty>No players match</Empty>
      ) : (
        <div className="player-panel">
          <ul className="player-rows">
            {found.map((row) => (
              <li
                className="player-row"
                key={row.person.id}
                data-wear={wearOf(row.person.id)}
              >
                <button
                  type="button"
                  className="player-row-label"
                  onClick={() => onPick(row)}
                >
                  <Jersey number={row.person.number} />
                  <span className="player-name">
                    <strong>{row.person.name}</strong>
                    {(row.position ||
                      row.timing ||
                      marks.get(row.person.id)?.status) && (
                      <small>
                        {[
                          row.position,
                          row.timing,
                          marks.get(row.person.id)?.status
                            ? markWord(marks.get(row.person.id)?.status ?? null)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

import { useState } from "react";
import { Empty, Sheet } from "../../ui";
import { type effectiveMarks, markWord, type RollRow } from "./ops";
import { Jersey } from "./parts";

/** True when every row of a group has the same position, which its heading already says. */
export const samePosition = (rows: { position: string | null }[]) =>
  rows.every((row) => row.position === rows[0]?.position);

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
      <input
        type="search"
        aria-label="Name or number"
        placeholder="Name or number"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {found.length === 0 ? (
        <Empty>No players match.</Empty>
      ) : (
        <div className="player-panel">
          <ul className="player-rows">
            {found.map((row) => (
              <li className="player-row" key={row.person.id}>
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

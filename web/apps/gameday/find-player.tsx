import { SearchField } from "../../../packages/ui/src";
import { wearOf } from "../../../packages/ui/src/wear";
import { Task } from "../../shell/side";
import { Empty } from "../../ui";
import { type effectiveMarks, markWord, type RollRow } from "./ops";
import { Jersey } from "./parts";

export function FindPlayer({
  rows,
  marks,
  onClose,
  onPick,
  text,
  onText,
}: {
  rows: RollRow[];
  marks: ReturnType<typeof effectiveMarks>;
  onClose: () => void;
  onPick: (row: RollRow) => void;
  /** Kept by the caller, so Back from a person finds the same names. */
  text: string;
  onText: (text: string) => void;
}) {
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
    <Task title="Find player" onClose={onClose} unsaved={false}>
      <SearchField
        label="Name or number"
        hideLabel
        placeholder="Name or number"
        value={text}
        onChange={(event) => onText(event.target.value)}
      />
      {found.length === 0 ? (
        <Empty>No players match</Empty>
      ) : (
        <ul className="player-rows player-rows--flush">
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
      )}
    </Task>
  );
}

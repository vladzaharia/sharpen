import { PeopleList } from "../../shell/pick-person";
import { Task } from "../../shell/side";
import { type effectiveMarks, markWord, type RollRow } from "./ops";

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
  const byId = new Map<string, RollRow>();
  for (const row of rows)
    if (!byId.has(row.person.id)) byId.set(row.person.id, row);
  return (
    <Task title="Find player" onClose={onClose} unsaved={false}>
      <PeopleList
        label="Find player"
        text={text}
        onText={onText}
        people={[...byId.values()].map((row) => {
          const status = marks.get(row.person.id)?.status;
          return {
            id: row.person.id,
            name: row.person.name,
            number: row.person.number,
            meta: [row.position, row.timing, status ? markWord(status) : null]
              .filter(Boolean)
              .join(" · "),
          };
        })}
        onPick={(id) => {
          const row = byId.get(id);
          if (row) onPick(row);
        }}
      />
    </Task>
  );
}

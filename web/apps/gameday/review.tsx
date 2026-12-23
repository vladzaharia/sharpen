import { plural } from "../../team/format";
import { Button, Sheet } from "../../ui";
import { conflictWords } from "./lineup-model";
import type { Conflict, Game } from "./ops";

const CHANGED = {
  answer: "an answer",
  mvp: "the MVP",
  roster: "the lineup",
  mark: "a mark",
} as const;

/** What the dock says while changes by others wait for review; null when none do. */
export function conflictLine(conflicts: Conflict[]) {
  const [first] = conflicts;
  if (!first) return null;
  return conflicts.length === 1
    ? `${first.by ?? "Someone"} changed ${CHANGED[first.kind ?? "mark"]}`
    : `${plural(conflicts.length, "change")} by others`;
}

/** Every change someone else got to first: Keep or Replace, or for the lineup Discard or Try again. */
export function ConflictReview({
  game,
  conflicts,
  resolve,
  onClose,
}: {
  game: Game;
  conflicts: Conflict[];
  resolve: (conflict: Conflict, replace: boolean) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <Sheet
      title="Changed by others"
      onClose={onClose}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <ul className="conflict-list">
        {conflicts.map((conflict) => {
          const words = conflictWords(conflict, game);
          return (
            <li key={conflict.opId}>
              <strong>{words.title}</strong>
              <p>{words.theirs}</p>
              <p>{words.mine}</p>
              <div className="actions">
                <Button onClick={() => void resolve(conflict, false)}>
                  {words.keep}
                </Button>
                <Button onClick={() => void resolve(conflict, true)}>
                  {words.replace}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

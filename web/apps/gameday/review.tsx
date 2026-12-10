import { plural } from "../../team/format";
import { Button, Sheet } from "../../ui";
import { conflictWords } from "./lineup-model";
import type { Conflict, Game } from "./ops";

/** The dock line that opens the review, on every tab. */
export function ConflictLine({
  conflicts,
  onReview,
}: {
  conflicts: Conflict[];
  onReview: () => void;
}) {
  if (!conflicts.length) return null;
  return (
    <div className="dock-line" role="status">
      <span>{plural(conflicts.length, "change")} not applied</span>
      <Button onClick={onReview}>Review</Button>
    </div>
  );
}

/** Every change someone else got to first: Keep or Replace, or for the lineup Discard or Retry. */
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
      title="Not applied"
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

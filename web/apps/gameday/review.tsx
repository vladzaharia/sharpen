import { plural } from "../../team/format";
import { Button, Sheet } from "../../ui";
import { answerWord, slotTitle } from "./lineup-model";
import { type Conflict, type Game, markWord } from "./ops";

/** What someone else did, and what this device tried, for one conflict. */
export function conflictWords(conflict: Conflict, game: Game) {
  const name = (id: string | null | undefined) =>
    (id && game.people.find((person) => person.id === id)?.name) || "Nobody";
  const by = conflict.by ?? "Someone";
  if (conflict.kind === "answer")
    return {
      title: name(conflict.personId),
      theirs: `${by} answered ${answerWord(conflict.current?.status)}`,
      mine: `You answered ${answerWord(conflict.mine)}`,
      keep: "Keep",
      replace: "Replace",
    };
  if (conflict.kind === "mvp")
    return {
      title: "MVP",
      theirs: `${by} chose ${name(conflict.current?.personId)}`,
      mine: `You chose ${name(conflict.mine)}`,
      keep: "Keep",
      replace: "Replace",
    };
  if (conflict.kind === "roster") {
    const change = conflict.mine;
    const slot = (id: string) =>
      game.roster?.slots.find((item) => item.slot === id)?.personId;
    const mine =
      change.action === "roster-move"
        ? `You moved ${name(slot(change.from) ?? slot(change.to))} to ${slotTitle(change.to)}`
        : change.action === "roster-publish"
          ? "You posted the lineup"
          : change.action === "roster-update"
            ? "You updated the lineup"
            : "You rebuilt the lineup";
    return {
      title: "Lineup",
      theirs: `${by} changed the lineup`,
      mine,
      keep: "Discard",
      replace: "Retry",
    };
  }
  return {
    title: name(conflict.personId),
    theirs: `${by} marked ${markWord(conflict.current.status)}`,
    mine: `You marked ${markWord(conflict.mine)}`,
    keep: "Keep",
    replace: "Replace",
  };
}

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

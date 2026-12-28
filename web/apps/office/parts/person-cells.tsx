import type { ReactNode } from "react";
import { Crest, emojiCrest } from "../../../brand";
import { Styles } from "../../../shell/styles";
import css from "./person.css?url";

export type CellTeam = {
  id: string;
  name: string;
  logo_emoji_id: string | null;
};

/** The styles of the cells below. A page with a table of people draws it once. */
export const PersonCellStyles = () => <Styles href={css} />;

/** A name that opens its row, with what is to be decided beside it. The row
 * itself is the stop for the keys. */
export function NameCell({
  name,
  word,
  under,
  beside,
  below,
  mark,
  onWord,
  onOpen,
}: {
  name: string;
  word?: { word: string; quiet?: boolean } | null;
  /** Shown under the name where the table is too narrow for its column. */
  under?: ReactNode;
  /** The line under stays when there is a word, after it. */
  beside?: boolean;
  /** The word always takes a line of its own. */
  below?: boolean;
  /** Stands beside the name: the letter worn. */
  mark?: ReactNode;
  /** Makes the word a way to the step it names. */
  onWord?: () => void;
  onOpen(): void;
}) {
  return (
    <span className="office-person__name">
      <button type="button" tabIndex={-1} onClick={onOpen}>
        {name}
      </button>
      {mark}
      {word && (
        <em
          data-quiet={word.quiet || undefined}
          data-below={below || undefined}
        >
          {onWord ? (
            <button
              type="button"
              className="office-person__word"
              onClick={onWord}
            >
              {word.word}
            </button>
          ) : (
            word.word
          )}
        </em>
      )}
      {(!word || beside) && under && <small>{under}</small>}
    </span>
  );
}

/** Crest and name. Only the crest is seen where the table is narrow. */
export function TeamCell({ teams }: { teams: readonly CellTeam[] }) {
  if (!teams.length) return <span className="office-person__none">None</span>;
  return (
    <span className="office-person__team">
      {teams.map((team) => (
        <span key={team.id} title={team.name}>
          <Crest team={emojiCrest(team)} size={22} decorative />
          <span>{team.name}</span>
        </span>
      ))}
    </span>
  );
}

export const orNone = (text?: string | null) =>
  text || (
    <span className="office-person__none">
      <span aria-hidden="true">–</span>
      <span className="sr-only">None</span>
    </span>
  );

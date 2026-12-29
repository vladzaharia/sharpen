import { Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { ListRow, RowList } from "../../../../packages/ui/src";
import {
  type ClipMarker,
  type Metric,
  teaching,
} from "../../../../src/team/coaching/topics";
import { FilmStyles } from "../film/styles";
import css from "./row.css?url";

/** Clips, drills, games: one list on every page. `plain` has nothing before the
 * names, `small` is a line of words. */
export function Rows({
  label,
  plain,
  small,
  action,
  children,
}: {
  label: string;
  plain?: boolean;
  small?: boolean;
  /** Its rows have a control of their own at the end. */
  action?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="hone-row" data-small={small ? "" : undefined}>
      <FilmStyles href={css} />
      <RowList label={label} cells={{ lead: !plain, fact: true, last: action }}>
        {children}
      </RowList>
    </div>
  );
}

export type RowProps = {
  /** `FilmStill` that follows, `DrillStill` cut, a `Crest` or a sign. */
  still?: ReactNode;
  /** On the lower edge of the still: "0:48", "3 of 5". */
  tab?: ReactNode;
  name: string;
  /** Says what a press does, where the name alone does not. It holds the name. */
  says?: string;
  fact?: ReactNode;
  /** At the end of the line, and small beneath it. */
  end?: ReactNode;
  note?: ReactNode;
  /** This one stands on the page now. */
  here?: boolean;
  /** One control for the row, an `IconButton`. */
  action?: ReactNode;
  /** The id of what it stands for, where two rows can have one name. */
  item?: string;
  /** Finds the row again when the page is come back to. */
  back?: string;
  onOpen?: () => void;
};

export function Row({
  still,
  tab,
  name,
  says,
  fact,
  end,
  note,
  here,
  action,
  item = name,
  back,
  onOpen,
}: RowProps) {
  return (
    <ListRow
      item={item}
      className={here ? "hone-row__here" : ""}
      name={name}
      meta={fact}
      lead={
        <span className="hone-row__still">
          {still}
          {tab != null && <span className="hone-row__tab">{tab}</span>}
        </span>
      }
      fact={
        (end != null || note != null) && (
          <span className="hone-row__end">
            {end}
            {note != null && <small>{note}</small>}
          </span>
        )
      }
      menu={action}
      open={
        onOpen && (
          <button
            type="button"
            data-return={back}
            aria-label={says}
            aria-current={here ? "true" : undefined}
            onClick={onOpen}
          />
        )
      }
    />
  );
}

/** What to take from a clip, by the same words as in its review. */
export function Verdict({
  habit,
  clip: { matched },
}: {
  habit: Metric;
  clip: Pick<ClipMarker, "matched">;
}) {
  const word = teaching(habit, matched);
  const tone =
    word === "Repeat" ? "good" : word === "Improve" ? "bad" : undefined;
  return (
    <span className="hone-row__verdict" data-tone={tone}>
      {tone === "good" ? (
        <Check aria-hidden />
      ) : (
        tone === "bad" && <X aria-hidden />
      )}
      {word}
    </span>
  );
}

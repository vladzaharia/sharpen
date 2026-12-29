import { CalendarDays, ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Popover } from "../../../../packages/ui/src";
import type { Paint } from "../../../../packages/ui/src/paint";
import { media } from "../../../../packages/ui/src/tokens";
import { ALL_DATES } from "../../../../src/copy";
import { Task } from "../../../shell/side";
import { useMedia } from "../../../shell/standing";
import { FilmStyles } from "../film/styles";
import css from "./choice.css?url";
import { Row, type RowProps, Rows } from "./row";

/** A date, a habit or an opponent to choose. `head` is how it stands in the
 * line of the page, where its row says more or less. */
export type ChoiceRow = Pick<
  RowProps,
  "name" | "fact" | "still" | "end" | "note"
> & { id: string; head?: string };

/** The first row, for all of them together. */
export type Every = { name: string; sign: ReactNode };
export const EVERY_DATE: Every = {
  name: ALL_DATES,
  sign: <CalendarDays aria-hidden />,
};

/** The one that stands on the page, and the way to another. With one only
 * there is nothing to choose: it is said and not pressed. */
export function Choice({
  label,
  value,
  rows,
  all,
  paint = "plus",
  onChange,
}: {
  /** What is chosen, in one word: "Dates". */
  label: string;
  /** Null for all of them. */
  value: string | null;
  rows: readonly ChoiceRow[];
  all?: Every;
  paint?: Paint;
  onChange: (id: string | null) => void;
}) {
  const wide = useMedia(media.three);
  const [open, setOpen] = useState(false);
  const chosen = rows.find(({ id }) => id === value);
  const words = chosen
    ? (chosen.head ?? chosen.name)
    : value === null && all
      ? all.name
      : label;
  if (rows.length < 2 && (chosen || !rows.length))
    return chosen ? <span className="hone-choice__one">{words}</span> : null;

  const pick = (id: string | null) => {
    setOpen(false);
    if (id !== value) onChange(id);
  };
  const plain = !rows.some(({ still }) => still);
  const list = (
    <div className="hone-choice__list">
      <Rows label={label} plain={plain}>
        {all && (
          <Row
            item="all"
            still={all.sign}
            name={all.name}
            here={value === null}
            onOpen={() => pick(null)}
          />
        )}
        {rows.map(({ id, head: _, ...row }) => (
          <Row
            key={id}
            {...row}
            item={id}
            here={id === value}
            onOpen={() => pick(id)}
          />
        ))}
      </Rows>
    </div>
  );
  const button = (
    <button
      type="button"
      className="hone-choice"
      aria-haspopup="dialog"
      onClick={wide ? undefined : () => setOpen(true)}
    >
      {words !== label && <span className="sr-only">{label}: </span>}
      <span className="hone-choice__words">{words}</span>
      <ChevronDown aria-hidden />
    </button>
  );
  return (
    <>
      <FilmStyles href={css} />
      {wide ? (
        <Popover
          label={label}
          trigger={button}
          align="end"
          className="hone-choice__drop"
          open={open}
          onOpenChange={setOpen}
        >
          {list}
        </Popover>
      ) : (
        <>
          {button}
          {open && (
            <Task title={label} paint={paint} onClose={() => setOpen(false)}>
              {list}
            </Task>
          )}
        </>
      )}
    </>
  );
}

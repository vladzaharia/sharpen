import { SlidersHorizontal } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Button, IconButton, SearchField } from "../../../packages/ui/src";
import { sortOptions } from "../../../src/training/platform";
import { plural } from "../../team/format";
import { FilterTask, type Pick, SortMenu } from "./find";
import { DimRink } from "./library-side";

export type { Pick };

export type Finding = {
  item: "session" | "skill" | "drill";
  total: number;
  query: string;
  setQuery: (query: string) => void;
  sort?: string;
  setSort: (sort: string) => void;
  picks: Pick[];
  narrow: number;
  /** Everything off but the order, and `query` where the words stay. */
  clear: (query?: string) => void;
};

/** Search, filters, order and count, over one list. */
export function Find({
  find,
  chips,
  children,
  none,
  closest,
}: {
  find: Finding;
  chips?: ReactNode;
  children: ReactNode;
  /** What an empty list says when it is not the search's doing. */
  none?: string;
  /** The same search with the filters off. */
  closest?: ReactNode;
}) {
  const { item, total, query, setQuery, sort, setSort, picks, narrow, clear } =
    find;
  const [filtering, filter] = useState(false);
  const top = useRef<HTMLElement>(null);
  const words = query.trim();
  const order = sort ?? sortOptions[0];
  const count = plural(total, item);
  return (
    <div
      className="hone-library__list"
      data-finding={!!words || narrow > 0 || undefined}
    >
      <search ref={top} aria-label={`Find a ${item}`}>
        <div className="hone-library__seek">
          <SearchField
            label={`Find a ${item}`}
            hideLabel
            placeholder={`Find a ${item}`}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            // The keyboard takes the lower half: the answer stands in the upper one.
            onFocus={() => {
              if (matchMedia("(pointer: coarse)").matches)
                requestAnimationFrame(() =>
                  top.current?.scrollIntoView({ block: "start" }),
                );
            }}
          />
          <IconButton
            label={narrow ? `Filters, ${narrow} on` : "Filters"}
            aria-haspopup="dialog"
            aria-expanded={filtering}
            onClick={() => filter(true)}
          >
            <SlidersHorizontal size={20} aria-hidden />
            {narrow > 0 && (
              <b className="hone-library__on" aria-hidden>
                {narrow}
              </b>
            )}
          </IconButton>
        </div>
        <div className="hone-library__chips">{chips}</div>
      </search>
      {total > 0 && (
        <div className="hone-library__count">
          <h2>{count}</h2>
          <SortMenu sort={order} options={sortOptions} setSort={setSort} />
          <span className="sr-only" role="status">
            {`Sorted by ${order}, ${count}`}
          </span>
        </div>
      )}
      {total ? (
        children
      ) : (
        <div className="hone-library__none">
          {none && <DimRink />}
          <p role="status">
            {none ??
              (words ? `No ${item} by that name` : `No ${item} like that`)}
          </p>
          {(none || narrow > 0) && (
            <Button
              variant="primary"
              onClick={() => (none ? clear() : clear(query))}
            >
              {none ? `All ${item}s` : "Clear filters"}
            </Button>
          )}
          {!none && closest}
        </div>
      )}
      {filtering && (
        <FilterTask
          {...{ count, total, picks }}
          clear={() => clear(query)}
          narrowed={narrow > 0}
          onClose={() => filter(false)}
        />
      )}
    </div>
  );
}

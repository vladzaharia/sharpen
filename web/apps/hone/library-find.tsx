import { ArrowUpDown, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Button,
  Chips,
  IconButton,
  Menu,
  MenuItem,
  SearchField,
} from "../../../packages/ui/src";
import { sortOptions } from "../../../src/training/platform";
import { Task } from "../../shell/side";
import { plural } from "../../team/format";
import { DimRink } from "./library-side";

export type Pick = {
  label: string;
  options: readonly string[];
  value?: string;
  set: (value?: string) => void;
};

/** One choice of several. The first is "any" and holds nothing back. */
function Choose({ label, options, value, set }: Pick) {
  const any = options[0] ?? "";
  return (
    <section className="hone-library__pick">
      <p aria-hidden>{label}</p>
      <Chips
        label={label}
        single
        options={options.map((option, n) => ({
          value: option,
          label: n ? option : "Any",
        }))}
        value={[value ?? any]}
        onChange={([next]) =>
          set(next === undefined || next === any ? undefined : next)
        }
      />
    </section>
  );
}

export type Finding = {
  item: "session" | "skill" | "drill";
  total: number;
  query: string;
  setQuery: (query: string) => void;
  sort?: string;
  setSort: (sort: string) => void;
  picks: Pick[];
  narrow: number;
  clear: () => void;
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
  const words = query.trim();
  const order = sort ?? sortOptions[0];
  const count = plural(total, item);
  return (
    <div className="hone-library__list">
      <search aria-label={`Find a ${item}`}>
        <div className="hone-library__seek">
          <SearchField
            label={`Search ${item}s`}
            hideLabel
            placeholder={`Search ${item}s`}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <IconButton
            label={narrow ? `Filters, ${narrow} on` : "Filters"}
            aria-haspopup="dialog"
            aria-expanded={filtering}
            onClick={() => filter(true)}
          >
            <SlidersHorizontal size={20} aria-hidden />
          </IconButton>
        </div>
        <div className="hone-library__chips">{chips}</div>
      </search>
      {!(none && !total) && (
        <div className="hone-library__count">
          <h2>{count}</h2>
          {(words || narrow > 0) && (
            <Button
              variant="quiet"
              className="hone-library__clear"
              onClick={clear}
            >
              Clear
            </Button>
          )}
          <Menu
            label="Sort by"
            align="end"
            trigger={
              <Button variant="quiet" aria-label={`Sorted by ${order}`}>
                <ArrowUpDown size={18} aria-hidden />
                {order}
              </Button>
            }
          >
            {sortOptions.map((option) => (
              <MenuItem key={option} onClick={() => setSort(option)}>
                {option}
              </MenuItem>
            ))}
          </Menu>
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
          <p>
            {none ??
              (words ? `No ${item} by that name` : `No ${item} like that`)}
          </p>
          <Button variant="primary" onClick={clear}>
            {none ? `All ${item}s` : narrow ? "Clear filters" : "Clear search"}
          </Button>
          {!none && closest}
        </div>
      )}
      {filtering && (
        <Task
          title="Filters"
          onClose={() => filter(false)}
          footer={
            <div className="hone-library__ends">
              <Button size="big" disabled={!words && !narrow} onClick={clear}>
                Clear
              </Button>
              <Button
                variant="primary"
                size="big"
                disabled={!total}
                onClick={() => filter(false)}
              >
                {total ? `Show ${count}` : "Nothing fits"}
              </Button>
            </div>
          }
        >
          <div className="hone-library__picks">
            {picks.map((pick) => (
              <Choose key={pick.label} {...pick} />
            ))}
          </div>
        </Task>
      )}
    </div>
  );
}

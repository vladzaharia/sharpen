import { ArrowUpDown } from "lucide-react";
import { Button, Chips, Menu, MenuItem } from "../../../packages/ui/src";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import css from "./find.css?url";

/** One narrowing of a list. The first option is "Any" and holds nothing back. */
export type Pick = {
  label: string;
  options: readonly (string | { value: string; label: string })[];
  value?: string;
  set: (value?: string) => void;
};

/** One narrowing as a row of chips. */
export function Choose({ label, options, value, set }: Pick) {
  const all = options.map((option) =>
    typeof option === "string" ? { value: option, label: option } : option,
  );
  const any = all[0]?.value ?? "";
  return (
    <section className="hone-find__pick">
      <Styles href={css} />
      <p aria-hidden>{label}</p>
      <Chips
        label={label}
        single
        options={all.map((option, n) =>
          n ? option : { value: option.value, label: "Any" },
        )}
        value={[value ?? any]}
        onChange={([next]) =>
          set(next === undefined || next === any ? undefined : next)
        }
      />
    </section>
  );
}

/** The filters of a list, at the side. Each choice counts at once. */
export function FilterTask({
  count,
  total,
  picks,
  narrowed,
  paint,
  clear,
  onClose,
}: {
  /** As the button says it: "34 sessions". */
  count: string;
  total: number;
  picks: Pick[];
  narrowed: boolean;
  paint?: "plus";
  clear: () => void;
  onClose: () => void;
}) {
  return (
    <Task
      title="Filters"
      paint={paint}
      onClose={onClose}
      footer={
        <div className="hone-find__ends">
          <Button size="big" disabled={!narrowed} onClick={clear}>
            Clear
          </Button>
          <Button
            variant="primary"
            size="big"
            disabled={!total}
            onClick={onClose}
          >
            Show {count}
          </Button>
        </div>
      }
    >
      <div className="hone-find__picks">
        {picks.map((pick) => (
          <Choose key={pick.label} {...pick} />
        ))}
      </div>
    </Task>
  );
}

export function SortMenu({
  sort,
  options,
  setSort,
}: {
  sort: string;
  options: readonly string[];
  setSort: (sort: string) => void;
}) {
  return (
    <Menu
      label="Sort by"
      align="end"
      trigger={
        <Button variant="quiet" aria-label={`Sorted by ${sort}`}>
          <ArrowUpDown size={18} aria-hidden />
          {sort}
        </Button>
      }
    >
      {options.map((option) => (
        <MenuItem key={option} onClick={() => setSort(option)}>
          {option}
        </MenuItem>
      ))}
    </Menu>
  );
}

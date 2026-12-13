import {
  ChevronDown,
  ChevronRight,
  Square,
  SquareCheck,
  SquareMinus,
} from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { Checkbox, Fieldset } from "./choices.js";
import {
  type BranchOption,
  checked,
  type FieldProps,
  type Many,
  matches,
  useCursor,
  useValues,
  Values,
} from "./choose-items.js";
import { SearchField } from "./input-fields.js";
import { useFormReset } from "./input-state.js";

type Props = FieldProps &
  Many & {
    options: readonly BranchOption[];
    defaultExpanded?: readonly string[];
    searchLabel?: string;
    allLabel?: string;
  };
type Row = Omit<BranchOption, "children"> & {
  children: Row[];
  keys: string[];
  parent?: string;
};

/** Filtering happens before collecting the keys for a parent. Checking a
 * search result can never change a hidden or disabled descendant. */
function matching(
  items: readonly BranchOption[],
  query: string,
  parent?: string,
  locked = false,
): Row[] {
  const result: Row[] = [];
  for (const item of items) {
    const hit = !query || matches(item, query);
    const disabled = locked || item.disabled;
    const branch = Boolean(item.children?.length);
    const children = matching(
      item.children ?? [],
      hit ? "" : query,
      item.value,
      disabled,
    );
    if (!hit && !children.length) continue;
    const keys = branch
      ? children.flatMap((child) => child.keys)
      : disabled
        ? []
        : [item.value];
    result.push({
      ...item,
      parent,
      children,
      keys,
      disabled: disabled || !keys.length,
    });
  }
  return result;
}

function state(keys: readonly string[], selected: Set<string>) {
  const count = keys.filter((key) => selected.has(key)).length;
  return count === 0 ? false : count === keys.length ? true : "mixed";
}

export function CheckTree(props: Props) {
  const {
    label,
    error,
    options,
    form,
    disabled,
    defaultExpanded = [],
    searchLabel,
    allLabel,
  } = props;
  const field = useRef<HTMLFieldSetElement>(null);
  const node = useRef<HTMLDivElement>(null);
  const [values, change] = useValues(field, props);
  const selected = new Set(values);
  const [filter, search] = useState("");
  const [expanded, expand] = useState(defaultExpanded);
  const [folded, fold] = useState<readonly string[]>([]);
  useFormReset(field, () => {
    search("");
    expand(defaultExpanded);
    fold([]);
  });
  const query = filter.trim();
  const roots = matching(options, query);
  const keys = roots.flatMap((item) => item.keys);
  const all = state(keys, selected);
  function open(row: Row) {
    return query ? !folded.includes(row.value) : expanded.includes(row.value);
  }
  function toggle(row: Row) {
    if (!row.children.length) return;
    if (query) fold(checked(folded, [row.value], open(row)));
    else expand(checked(expanded, [row.value], !open(row)));
  }
  function visible(row: Row): Row[] {
    return open(row) ? [row, ...row.children.flatMap(visible)] : [row];
  }
  const rows = roots.flatMap(visible);
  const cursor = useCursor(
    node,
    rows,
    rows.find((item) => !item.disabled && selected.has(item.value))?.value,
    disabled,
  );
  function check(row: Row) {
    change(checked(values, row.keys, state(row.keys, selected) !== true));
  }
  let position = 0;
  function render(row: Row) {
    const index = position++;
    const branch = row.children.length > 0;
    const isOpen = branch && open(row);
    const marked = branch ? state(row.keys, selected) : selected.has(row.value);
    const Mark =
      marked === "mixed" ? SquareMinus : marked ? SquareCheck : Square;
    const Arrow = isOpen ? ChevronDown : ChevronRight;
    const id = cursor.itemId(index);
    // Give the branch its own name and focus bounds. The child group belongs
    // to this node in the accessibility tree, outside the row's click target.
    return (
      <Fragment key={row.value}>
        <div
          role="treeitem"
          tabIndex={-1}
          id={id}
          aria-owns={isOpen ? `${id}-items` : undefined}
          data-index={index}
          aria-label={row.label}
          aria-checked={marked}
          aria-disabled={row.disabled || disabled}
          aria-expanded={branch ? isOpen : undefined}
          data-active={cursor.active === row || undefined}
        >
          <div className="ui-choice-row">
            {branch && (
              <span className="ui-tree-toggle" data-toggle="">
                <Arrow aria-hidden size={17} />
              </span>
            )}
            <Mark aria-hidden size={18} />
            <span>{row.content ?? row.label}</span>
          </div>
        </div>
        {isOpen && (
          <fieldset id={`${id}-items`}>{row.children.map(render)}</fieldset>
        )}
      </Fragment>
    );
  }
  return (
    <Fieldset
      ref={field}
      label={label}
      disabled={disabled}
      form={form}
      error={error}
    >
      {searchLabel && (
        <SearchField
          label={searchLabel}
          form={form}
          disabled={disabled}
          value={filter}
          onChange={(event) => {
            search(event.currentTarget.value);
            fold([]);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && node.current?.tabIndex === 0) {
              event.preventDefault();
              node.current.focus();
            }
          }}
        />
      )}
      {allLabel && (
        <Checkbox
          label={allLabel}
          disabled={disabled || !keys.length}
          form={form}
          checked={all === true}
          indeterminate={all === "mixed"}
          onCheckedChange={(add) => change(checked(values, keys, add))}
        />
      )}
      {rows.length ? (
        <div
          {...cursor.props}
          role="tree"
          aria-label={label}
          aria-multiselectable
          aria-invalid={error ? true : undefined}
          className="ui-choice-list ui-tree"
          onClick={(event) => {
            if (
              !(event.target instanceof Element) ||
              disabled ||
              field.current?.matches(":disabled")
            )
              return;
            const hit = event.target.closest<HTMLElement>("[data-index]");
            const row = hit && rows[Number(hit.dataset.index)];
            if (!row || row.disabled) return;
            event.currentTarget.focus({ preventScroll: true });
            cursor.move(row);
            if (event.target.closest("[data-toggle]")) toggle(row);
            else check(row);
          }}
          onKeyDown={(event) => {
            const row = cursor.active;
            if (
              !row ||
              disabled ||
              event.nativeEvent.isComposing ||
              field.current?.matches(":disabled")
            )
              return;
            const { key } = event;
            if (key === " " || key === "Enter") {
              event.preventDefault();
              if (!event.repeat) check(row);
            } else if (key === "ArrowRight") {
              event.preventDefault();
              if (!open(row)) toggle(row);
              else cursor.move(row.children.find((item) => !item.disabled));
            } else if (key === "ArrowLeft") {
              event.preventDefault();
              if (row.children.length && open(row)) toggle(row);
              else cursor.move(rows.find((item) => item.value === row.parent));
            } else cursor.navigate(event);
          }}
        >
          {roots.map(render)}
        </div>
      ) : (
        <p role="status" className="ui-choice-empty">
          {query ? "No matches." : "No choices."}
        </p>
      )}
      <Values {...props} items={values} />
    </Fieldset>
  );
}

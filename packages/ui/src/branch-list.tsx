import { ChevronDown, ChevronRight, Folder, FolderOpen } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { type BranchOption, checked, useCursor } from "./choose-items.js";
import { Empty } from "./feedback.js";

export type Expansion = {
  expanded?: readonly string[];
  defaultExpanded?: readonly string[];
  onExpandedChange?: (keys: string[]) => void;
};

type Line<T> = {
  item: T;
  value: string;
  parent?: string;
  level: number;
  index: number;
  setSize: number;
  position: number;
  open?: boolean;
  children: Line<T>[];
};

/** A tree and its tabular representation use the same order and ancestry. */
export function useBranches<T>(
  options: Expansion,
  items: readonly T[],
  key: (item: T) => string,
  children: (item: T) => readonly T[] | undefined,
) {
  const [opened, change] = useState(options.defaultExpanded ?? []);
  const expanded = options.expanded ?? opened;
  const visible = new Set(expanded);
  const rows: Line<T>[] = [];
  function descend(
    siblings: readonly T[],
    level: number,
    parent?: string,
  ): Line<T>[] {
    return siblings.map((item, i) => {
      const value = key(item);
      const nested = children(item);
      const open = nested?.length ? visible.has(value) : undefined;
      const row: Line<T> = {
        item,
        value,
        parent,
        level,
        index: rows.length,
        setSize: siblings.length,
        position: i + 1,
        open,
        children: [],
      };
      rows.push(row);
      if (open && nested) row.children = descend(nested, level + 1, value);
      return row;
    });
  }
  const roots = descend(items, 1);
  function toggle(row: Line<T>) {
    if (row.open === undefined) return;
    const next = checked(expanded, [row.value], !row.open);
    if (options.expanded === undefined) change(next);
    options.onExpandedChange?.(next);
  }
  return { roots, rows, toggle };
}

type Props = Expansion & {
  label: string;
  items: readonly BranchOption[];
  files?: boolean;
  value?: string;
  defaultValue?: string;
  onValueChange?: (key: string) => void;
};

export function Tree(props: Props) {
  const { label, items, files, value, defaultValue, onValueChange } = props;
  const [local, setLocal] = useState(defaultValue);
  const chosen = value ?? local;
  const node = useRef<HTMLDivElement>(null);
  const { rows, roots, toggle } = useBranches(
    props,
    items,
    (item) => item.value,
    (item) => item.children,
  );
  const blocked = new Set<string>();
  const options = rows.map((row) => {
    const disabled =
      row.item.disabled ||
      (row.parent !== undefined && blocked.has(row.parent));
    if (disabled) blocked.add(row.value);
    return { ...row.item, disabled };
  });
  const cursor = useCursor(node, options, chosen);
  function activate(index: number) {
    const option = options[index];
    const row = rows[index];
    if (!option || !row || option.disabled) return;
    cursor.move(option);
    if (row.open !== undefined) toggle(row);
    else {
      if (value === undefined) setLocal(option.value);
      onValueChange?.(option.value);
    }
  }
  function entry(row: Line<BranchOption>) {
    const { item, index, open } = row;
    const Icon = files
      ? open
        ? FolderOpen
        : Folder
      : open
        ? ChevronDown
        : ChevronRight;
    const id = cursor.itemId(index);
    return (
      <Fragment key={row.value}>
        <div
          role="treeitem"
          id={id}
          aria-owns={open ? `${id}-items` : undefined}
          data-branch={index}
          tabIndex={-1}
          aria-label={item.label}
          aria-disabled={options[index]?.disabled}
          aria-expanded={open}
          aria-selected={open === undefined ? chosen === row.value : undefined}
          data-current={cursor.active === options[index] || undefined}
        >
          <div className="ui-branch-line">
            {open !== undefined && <Icon size={17} aria-hidden />}
            <span>{item.content ?? item.label}</span>
          </div>
        </div>
        {open && (
          <fieldset id={`${id}-items`}>{row.children.map(entry)}</fieldset>
        )}
      </Fragment>
    );
  }
  return roots.length ? (
    <div
      role="tree"
      aria-label={label}
      {...cursor.props}
      className="ui-branches"
      onKeyDown={(event) => {
        const active = cursor.active;
        if (!active || event.nativeEvent.isComposing) return;
        const row = rows[options.indexOf(active)];
        if (!row) return;
        const { key } = event;
        if (key === "Enter" || key === " ") {
          event.preventDefault();
          if (!event.repeat) activate(row.index);
        } else if (key === "ArrowRight") {
          event.preventDefault();
          if (!row.open) toggle(row);
          else
            cursor.move(
              options.find(
                (item, i) => rows[i]?.parent === row.value && !item.disabled,
              ),
            );
        } else if (key === "ArrowLeft") {
          event.preventDefault();
          if (row.open) toggle(row);
          else cursor.move(options.find((item) => item.value === row.parent));
        } else cursor.navigate(event);
      }}
      onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        const line = event.target.closest<HTMLElement>("[data-branch]");
        if (!line) return;
        event.currentTarget.focus({ preventScroll: true });
        activate(Number(line.dataset.branch));
      }}
    >
      {roots.map(entry)}
    </div>
  ) : (
    <Empty>No items.</Empty>
  );
}

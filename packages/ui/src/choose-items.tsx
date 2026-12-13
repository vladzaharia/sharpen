import {
  type KeyboardEvent,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ChoiceOption } from "./choices.js";
import { useChoice } from "./input-state.js";

export type SelectionOption = ChoiceOption & {
  group?: string;
  keywords?: readonly string[];
};
export type BranchOption = ChoiceOption & {
  children?: readonly BranchOption[];
};
export type FieldProps = {
  label: string;
  name?: string;
  form?: string;
  disabled?: boolean;
  error?: string | null;
};
export type Many = {
  value?: readonly string[];
  defaultValue?: readonly string[];
  onValueChange?: (values: string[]) => void;
};

export function useValues(
  node: RefObject<HTMLInputElement | HTMLFieldSetElement | null>,
  props: Many,
) {
  const [values, update] = useChoice<readonly string[]>(
    node,
    {
      value: props.value,
      defaultValue: props.defaultValue,
      onValueChange: (next) => props.onValueChange?.([...next]),
    },
    [],
  );
  return [[...new Set(values)], update] as const;
}

/** Submit one successful form control per committed value, including locks.
 * Search fragments and intermediate checks are deliberately unnamed. */
export function Values({
  name,
  form,
  disabled,
  items,
}: Pick<FieldProps, "name" | "form" | "disabled"> & {
  items: readonly string[];
}) {
  return name
    ? items.map((value) => (
        <input
          type="hidden"
          key={value}
          name={name}
          form={form}
          disabled={disabled}
          value={value}
        />
      ))
    : null;
}

export function checked(
  values: readonly string[],
  keys: readonly string[],
  add: boolean,
) {
  const result = new Set(values);
  for (const key of keys) {
    if (add) result.add(key);
    else result.delete(key);
  }
  return [...result];
}

export function matches(option: SelectionOption, query: string) {
  const text = [option.label, ...(option.keywords ?? [])]
    .join(" ")
    .toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** Keep one tab stop and move the active descendant independently from
 * selection. The same keys traverse a flat list and a tree's visible rows. */
export function useCursor<T extends ChoiceOption>(
  node: RefObject<HTMLDivElement | null>,
  rows: readonly T[],
  initial: string | undefined,
  disabled?: boolean,
) {
  const id = useId();
  const [cursor, setCursor] = useState<string>();
  const search = useRef({ text: "", at: 0 });
  const available = rows.filter((row) => !row.disabled);
  const active =
    available.find((row) => row.value === cursor) ??
    available.find((row) => row.value === initial) ??
    available[0];
  const itemId = (index: number) => `${id}-${index}`;
  const activeId = active && itemId(rows.indexOf(active));
  const inert = disabled || !active;
  function move(row: T | undefined) {
    if (row && !row.disabled) setCursor(row.value);
  }
  function reveal() {
    const list = node.current;
    const item = activeId && list?.ownerDocument.getElementById(activeId);
    if (!list || !item || list.ownerDocument.activeElement !== list) return;
    const line = item.firstElementChild ?? item;
    const bounds = list.getBoundingClientRect();
    const rect = line.getBoundingClientRect();
    const bottom = bounds.top + list.clientTop + list.clientHeight;
    if (rect.top < bounds.top + list.clientTop)
      list.scrollTop += rect.top - bounds.top - list.clientTop;
    else if (rect.bottom > bottom) list.scrollTop += rect.bottom - bottom;
  }
  useLayoutEffect(reveal);
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !active ||
      inert ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.nativeEvent.isComposing
    )
      return;
    const { key } = event;
    const i = available.indexOf(active);
    let next: T | undefined;
    if (key === "Home") next = available[0];
    else if (key === "End") next = available.at(-1);
    else if (key === "ArrowDown") next = available[i + 1];
    else if (key === "ArrowUp") next = available[i - 1];
    else if (key.length === 1 && key !== " ") {
      const letter = key.toLocaleLowerCase();
      const now = performance.now();
      const before = now - search.current.at > 650 ? "" : search.current.text;
      const text = before === letter ? letter : before + letter;
      search.current = { text, at: now };
      const start = text.length === 1 ? i + 1 : i;
      next = [...available.slice(start), ...available.slice(0, start)].find(
        (row) => row.label.toLocaleLowerCase().startsWith(text),
      );
    } else return;
    event.preventDefault();
    move(next);
  }
  return {
    active,
    move,
    itemId,
    navigate,
    props: {
      ref: node,
      "aria-activedescendant": inert ? undefined : activeId,
      "aria-disabled": inert || undefined,
      tabIndex: inert ? undefined : 0,
      onFocus: reveal,
      onBlur: () => {
        search.current = { text: "", at: 0 };
        setCursor(undefined);
      },
    },
  };
}

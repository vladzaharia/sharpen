import { ArrowUp, GripVertical } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { IconButton } from "./buttons.js";
import { drag } from "./drag.js";
import { feel } from "./feel.js";
import { flip } from "./motion.js";

export type SortItem = { id: string; label: string };

/** The list with one item in another place. The same list if nothing moves. */
export function moved<T>(items: readonly T[], from: number, to: number) {
  const item = items[from];
  if (item === undefined || from === to || !(to in items)) return items;
  const next = items.filter((_, index) => index !== from);
  next.splice(to, 0, item);
  return next;
}

/** Where a row lands that was carried this far. It takes a place once it
 * covers more than half of the row that has it. */
export function landing(
  rows: readonly { top: number; height: number }[],
  from: number,
  delta: number,
) {
  const own = rows[from];
  if (!own) return from;
  const top = own.top + delta;
  const bottom = top + own.height;
  let to = from;
  for (const [index, row] of rows.entries()) {
    const middle = row.top + row.height / 2;
    if (index < from && top < middle) return index;
    if (index > from && bottom > middle) to = index;
  }
  return to;
}

type Held = {
  row: HTMLElement;
  from: number;
  to: number;
  rows: { top: number; height: number }[];
};

/** A list in the order of the person: carried by its handle, moved with the
 * arrow keys on it, or one place up with a button. */
export function Reorder<T extends SortItem>({
  label,
  items,
  disabled,
  up = true,
  row,
  onChange,
  children,
}: {
  label: string;
  items: readonly T[];
  disabled?: boolean;
  /** Without the button where the row already offers every move. */
  up?: boolean;
  onChange: (items: T[]) => void;
  /** The look of a row that is more than a line. */
  row?: (item: T, index: number) => { className: string; style: CSSProperties };
  /** What a row shows in place of its label. */
  children?: (item: T, index: number) => ReactNode;
}) {
  const list = useRef<HTMLOListElement>(null);
  const held = useRef<Held | null>(null);
  const latest = useRef({ items, onChange });
  const [message, announce] = useState("");
  useLayoutEffect(() => {
    latest.current = { items, onChange };
  });
  const rows = useCallback(
    () => [...(list.current?.children ?? [])] as HTMLElement[],
    [],
  );

  /** Puts every row back into the flow, in the same step as `change`. */
  const settle = useCallback(
    (change: () => void) => {
      const own = held.current?.row;
      held.current = null;
      const motion = flip(rows(), () => {
        list.current?.removeAttribute("data-carries");
        for (const row of rows()) row.style.translate = "";
        change();
      });
      void motion.finished.then(() => {
        if (held.current?.row !== own) own?.removeAttribute("data-held");
      });
    },
    [rows],
  );
  const place = useCallback(
    (from: number, to: number) => {
      const { items, onChange } = latest.current;
      const item = items[from];
      const next = moved(items, from, to);
      if (!item || next === items) return settle(() => {});
      const focus = document.activeElement;
      settle(() => flushSync(() => onChange([...next])));
      // A row that the browser moves loses the focus in it.
      if (
        focus instanceof HTMLElement &&
        list.current?.contains(focus) &&
        document.activeElement !== focus
      )
        focus.focus({ preventScroll: true });
      feel("light", list.current ?? undefined);
      announce(`${item.label} moved to ${to + 1} of ${items.length}.`);
    },
    [settle],
  );

  useEffect(() => {
    const cancel = () => {
      if (held.current) settle(() => {});
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || !held.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", cancel);
    };
  }, [settle]);

  const ids = items.map((item) => item.id).join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: other rows end what is carried and need their own handles.
  useEffect(() => {
    const stops = rows().map((row, from) =>
      drag(row, {
        axis: "y",
        start(down) {
          const grip =
            down.target instanceof Element &&
            down.target.closest<HTMLButtonElement>(".ui-reorder__grip");
          const all = rows();
          if (!grip || grip.matches(":disabled") || all.length < 2)
            return false;
          held.current = {
            row,
            from,
            to: from,
            rows: all.map((item) => ({
              top: item.offsetTop,
              height: item.offsetHeight,
            })),
          };
          for (const other of all) other.removeAttribute("data-held");
          row.setAttribute("data-held", "");
          list.current?.setAttribute("data-carries", "");
          feel("tick", row);
          return true;
        },
        move(delta) {
          const now = held.current;
          if (now?.row !== row) return;
          row.style.translate = `0 ${delta}px`;
          const to = landing(now.rows, from, delta);
          if (to === now.to) return;
          now.to = to;
          const step = now.rows[from]?.height ?? 0;
          for (const [index, other] of rows().entries()) {
            if (index === from) continue;
            const way =
              index > from && index <= to
                ? -step
                : index < from && index >= to
                  ? step
                  : 0;
            other.style.translate = way ? `0 ${way}px` : "";
          }
        },
        end(delta) {
          const now = held.current;
          if (now?.row === row) place(from, delta === 0 ? from : now.to);
        },
      }),
    );
    return () => {
      for (const stop of stops) stop();
      if (held.current) settle(() => {});
    };
  }, [ids, rows, settle, place]);

  function onKey(event: KeyboardEvent, index: number) {
    const to = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (to === undefined || event.altKey || event.ctrlKey || event.metaKey)
      return;
    event.preventDefault();
    if (held.current || !(to in items) || to === index) return;
    place(index, to);
    event.currentTarget.scrollIntoView({ block: "nearest" });
  }

  return (
    <>
      <ol
        className="ui-reorder"
        // biome-ignore lint/a11y/noRedundantRoles: Safari loses list semantics without visible native markers.
        role="list"
        aria-label={label}
        ref={list}
      >
        {items.map((item, index) => (
          <li
            key={item.id}
            className={`ui-reorder__row ${row?.(item, index).className ?? ""}`}
            style={row?.(item, index).style}
          >
            <button
              type="button"
              className="ui-reorder__grip"
              aria-label={`Move ${item.label}, arrow keys`}
              disabled={disabled}
              onKeyDown={(event) => onKey(event, index)}
            >
              <GripVertical aria-hidden />
            </button>
            <div className="ui-reorder__item">
              {children ? children(item, index) : <b>{item.label}</b>}
            </div>
            {up && (
              <IconButton
                label={`Move ${item.label} up`}
                variant="quiet"
                disabled={disabled}
                aria-disabled={disabled || index === 0}
                onClick={() => {
                  if (index) place(index, index - 1);
                }}
              >
                <ArrowUp aria-hidden />
              </IconButton>
            )}
          </li>
        ))}
      </ol>
      <span className="sr-only" role="status">
        {message}
      </span>
    </>
  );
}

/** The name `Reorder` had before. */
export const SortableList = Reorder;

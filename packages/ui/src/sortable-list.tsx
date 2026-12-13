import { ChevronDown, ChevronUp } from "lucide-react";
import {
  type PointerEvent,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { IconButton } from "./buttons.js";

export type SortItem = { id: string; label: string };
type Drag = {
  id: number;
  from: number;
  start: number;
  to: number;
};

export function SortableList<T extends SortItem>({
  label,
  items,
  disabled,
  onChange,
}: {
  label: string;
  items: readonly T[];
  disabled?: boolean;
  onChange: (items: T[]) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const drag = useRef<Drag | null>(null);
  const restore = useRef<HTMLElement | null>(null);
  const [target, mark] = useState<Drag | null>(null);
  const [message, announce] = useState("");

  const cancel = useCallback(() => {
    drag.current = null;
    mark(null);
  }, []);
  useLayoutEffect(() => {
    const focus = restore.current;
    if (focus?.isConnected) {
      focus.focus({ preventScroll: true });
      focus.scrollIntoView({ block: "nearest" });
    }
    restore.current = null;
    // External changes and lost focus invalidate the indices of any live drag.
    cancel();
    if (disabled || items.length < 2) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && drag.current) cancel();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", cancel);
    };
  }, [items, disabled, cancel]);

  function move(from: number, to: number, button?: HTMLElement) {
    const item = items[from];
    if (
      disabled ||
      from === to ||
      !item ||
      !items[to] ||
      list.current?.closest("fieldset:disabled")
    )
      return;
    const next = items.slice();
    next.splice(from, 1);
    next.splice(to, 0, item);
    restore.current = button ?? null;
    onChange(next);
    announce(`${item.label} moved to ${to + 1} of ${items.length}.`);
  }

  function position(event: PointerEvent<HTMLDivElement>) {
    const held = drag.current;
    const root = list.current;
    if (!held || !root || event.pointerId !== held.id) return;
    const y = event.clientY;
    let to = held.from;
    if (Math.abs(y - held.start) > 5) {
      for (const [i, row] of Array.from(root.children).entries()) {
        const box = row.getBoundingClientRect();
        const mid = box.top + box.height / 2;
        if (i < held.from && y <= mid) {
          to = i;
          break;
        }
        if (i > held.from && y >= mid) to = i;
      }
    }
    if (to !== held.to) {
      drag.current = { ...held, to };
      mark(to === held.from ? null : drag.current);
    }
  }
  return (
    <>
      <ol
        className="ui-sort-list"
        // biome-ignore lint/a11y/noRedundantRoles: Safari loses list semantics without visible native markers.
        role="list"
        aria-label={label}
        ref={list}
        data-disabled={disabled || undefined}
      >
        {items.map((item, index) => {
          const up = `Move ${item.label} up`;
          const down = `Move ${item.label} down`;
          return (
            <li
              key={item.id}
              data-lifted={target?.from === index || undefined}
              data-insert={
                target?.to === index
                  ? index < target.from
                    ? "before"
                    : "after"
                  : undefined
              }
            >
              <div
                className="ui-sort-grip"
                onPointerDown={(event) => {
                  if (
                    !event.isPrimary ||
                    event.button !== 0 ||
                    disabled ||
                    items.length < 2 ||
                    event.currentTarget.closest("fieldset:disabled")
                  )
                    return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = {
                    id: event.pointerId,
                    start: event.clientY,
                    from: index,
                    to: index,
                  };
                }}
                onPointerMove={position}
                onPointerCancel={cancel}
                onLostPointerCapture={cancel}
                onPointerUp={(event) => {
                  if (drag.current?.id !== event.pointerId) return;
                  position(event);
                  const { from, to } = drag.current;
                  if (!list.current) return;
                  const { left, right, top, bottom } =
                    list.current.getBoundingClientRect();
                  cancel();
                  if (
                    event.clientX >= left &&
                    event.clientX <= right &&
                    event.clientY >= top &&
                    event.clientY <= bottom
                  )
                    move(from, to);
                }}
              >
                <span aria-hidden>{index + 1}</span>
                <span>{item.label}</span>
              </div>
              <div className="ui-sort-actions">
                <IconButton
                  label={up}
                  disabled={disabled}
                  aria-disabled={disabled || !index}
                  onClick={(event) =>
                    move(index, index - 1, event.currentTarget)
                  }
                >
                  <ChevronUp size={20} aria-hidden />
                </IconButton>
                <IconButton
                  label={down}
                  disabled={disabled}
                  aria-disabled={disabled || index === items.length - 1}
                  onClick={(event) =>
                    move(index, index + 1, event.currentTarget)
                  }
                >
                  <ChevronDown size={20} aria-hidden />
                </IconButton>
              </div>
            </li>
          );
        })}
      </ol>
      <span className="sr-only" role="status">
        {message}
      </span>
    </>
  );
}

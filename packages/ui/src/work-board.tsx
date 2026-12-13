import { ArrowDown, ArrowUp, Move } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "./buttons.js";
import { Empty } from "./feedback.js";
import { Menu, MenuGroup, MenuItem } from "./popups.js";

export type BoardItem = {
  id: string;
  label: string;
  content?: ReactNode;
  disabled?: boolean;
};

export type BoardLane = {
  id: string;
  label: string;
  items: readonly BoardItem[];
  disabled?: boolean;
};

function canSwap(items: readonly BoardItem[], index: number, by: number) {
  const adjacent = items[index + by];
  return !!adjacent && !adjacent.disabled && !items[index]?.disabled;
}
function swap(items: readonly BoardItem[], index: number, by: number) {
  const order = [...items];
  const item = order[index];
  if (item) {
    order.splice(index, 1);
    order.splice(index + by, 0, item);
  }
  return order;
}

// A card can change parents, and browsers may drop button focus even on
// an in-place reordering. Follow its action to the committed position.
function useMove() {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const pending = useRef<string | null>(null);
  const [message, announce] = useState("");
  useLayoutEffect(() => {
    const key = pending.current;
    if (key === null) return;
    pending.current = null;
    const button = buttons.current.get(key);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  });
  function bind(key: string) {
    return (element: HTMLButtonElement | null) => {
      if (element) buttons.current.set(key, element);
      else buttons.current.delete(key);
    };
  }
  function moved(key: string, description: string) {
    pending.current = key;
    announce(description);
  }
  return {
    bind,
    moved,
    status: <output className="sr-only">{message}</output>,
  };
}

export function Queue({
  label,
  items,
  onValueChange,
}: {
  label: string;
  items: readonly BoardItem[];
  onValueChange: (next: BoardItem[]) => void;
}) {
  const { bind, moved, status } = useMove();
  if (!items.length) return <Empty>No items waiting.</Empty>;
  return (
    <>
      <ol className="ui-work-queue" aria-label={label}>
        {items.map((item, index) => (
          <li key={item.id}>
            <div>
              <div>{item.content ?? item.label}</div>
              <span className="ui-queue-actions">
                {([-1, 1] as const).map((by) => {
                  const name = by === 1 ? "down" : "up";
                  const key = `${name}-${item.id}`;
                  const Icon = by === 1 ? ArrowDown : ArrowUp;
                  const allowed = canSwap(items, index, by);
                  return (
                    <IconButton
                      key={key}
                      ref={bind(key)}
                      variant="quiet"
                      label={`Move ${item.label} ${name}`}
                      disabled={item.disabled}
                      aria-disabled={!allowed}
                      onClick={() => {
                        if (!allowed) return;
                        moved(
                          key,
                          `${item.label}, ${index + by + 1} of ${items.length}`,
                        );
                        onValueChange(swap(items, index, by));
                      }}
                    >
                      <Icon size={17} aria-hidden />
                    </IconButton>
                  );
                })}
              </span>
            </div>
          </li>
        ))}
      </ol>
      {status}
    </>
  );
}

export function Kanban({
  label,
  lanes,
  onValueChange,
}: {
  label: string;
  lanes: readonly BoardLane[];
  onValueChange: (next: BoardLane[]) => void;
}) {
  const { bind, moved, status } = useMove();
  if (!lanes.length) return <Empty>No lanes.</Empty>;
  return (
    <section className="ui-kanban" aria-label={label}>
      {lanes.map((lane) => {
        const others = lanes.filter((other) => other.id !== lane.id);
        const { items } = lane;
        return (
          <section key={lane.id} aria-label={lane.label}>
            <h3>{lane.label}</h3>
            {!items.length ? (
              <Empty>No tasks.</Empty>
            ) : (
              <ol>
                {items.map((item, index) => {
                  const action = `Move ${item.label}`;
                  const locked = lane.disabled || item.disabled;
                  const up = canSwap(items, index, -1);
                  const down = canSwap(items, index, 1);
                  function move(to: BoardLane, by = 0) {
                    if (locked || to.disabled) return;
                    const same = to === lane;
                    if (same && !canSwap(items, index, by)) return;
                    const next = same
                      ? swap(items, index, by)
                      : [...to.items, item];
                    moved(
                      item.id,
                      `${item.label}, ${to.label}, ${next.indexOf(item) + 1} of ${next.length}`,
                    );
                    onValueChange(
                      lanes.map((column) => {
                        if (column === to) return { ...column, items: next };
                        if (column === lane)
                          return {
                            ...lane,
                            items: items.filter((task) => task !== item),
                          };
                        return column;
                      }),
                    );
                  }
                  return (
                    <li key={item.id}>
                      <div>{item.content ?? item.label}</div>
                      <Menu
                        label={action}
                        disabled={
                          locked ||
                          !(
                            up ||
                            down ||
                            others.some((column) => !column.disabled)
                          )
                        }
                        trigger={
                          <IconButton
                            ref={bind(item.id)}
                            label={action}
                            variant="quiet"
                          >
                            <Move size={17} aria-hidden />
                          </IconButton>
                        }
                      >
                        <MenuItem disabled={!up} onClick={() => move(lane, -1)}>
                          Move up
                        </MenuItem>
                        <MenuItem
                          disabled={!down}
                          onClick={() => move(lane, 1)}
                        >
                          Move down
                        </MenuItem>
                        {!!others.length && (
                          <MenuGroup label="Move to">
                            {others.map((column) => (
                              <MenuItem
                                key={column.id}
                                disabled={column.disabled}
                                onClick={() => move(column)}
                              >
                                {column.label}
                              </MenuItem>
                            ))}
                          </MenuGroup>
                        )}
                      </Menu>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })}
      {status}
    </section>
  );
}

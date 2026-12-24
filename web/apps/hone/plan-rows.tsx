import { Ellipsis } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  IconButton,
  Menu,
  MenuItem,
  Reorder,
  type SortItem,
} from "../../../packages/ui/src";
import { moved } from "../../../packages/ui/src/reorder";

/** The pieces of a plan in their order, on the ice and off it: carried by the
 * handle, moved or removed from the row's menu, at once. */
export function PlanRows<T extends SortItem>({
  label,
  items,
  busy,
  row,
  order,
  remove,
  children,
}: {
  label: string;
  items: readonly T[];
  busy: boolean;
  row?: (item: T, index: number) => { className: string; style: CSSProperties };
  order: (items: T[]) => void;
  remove: (item: T) => void;
  children: (item: T, index: number, menu: ReactNode) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Where Remove was pressed: the row that takes its place takes the focus.
  const [removed, mark] = useState<{ at: number; length: number }>();
  useEffect(() => {
    if (!removed || busy || items.length >= removed.length) return;
    mark(undefined);
    const grips =
      box.current?.querySelectorAll<HTMLElement>(".ui-reorder__grip");
    (
      grips?.[Math.min(removed.at, grips.length - 1)] ??
      document.querySelector<HTMLElement>("[data-add]")
    )?.focus();
  }, [busy, items.length, removed]);
  return (
    <div ref={box} className="hone-rows">
      <Reorder
        label={label}
        items={items}
        disabled={busy}
        // The menu of a row holds every move.
        up={false}
        row={row}
        onChange={order}
      >
        {(item, i) =>
          children(
            item,
            i,
            <Menu
              label={`Actions for ${item.label}`}
              align="end"
              trigger={
                <IconButton label={`Actions for ${item.label}`} variant="quiet">
                  <Ellipsis aria-hidden />
                </IconButton>
              }
            >
              <MenuItem
                disabled={busy || i === 0}
                onClick={() => order([...moved(items, i, i - 1)])}
              >
                Move up
              </MenuItem>
              <MenuItem
                disabled={busy || i === items.length - 1}
                onClick={() => order([...moved(items, i, i + 1)])}
              >
                Move down
              </MenuItem>
              <MenuItem
                destructive
                disabled={busy}
                onClick={() => {
                  mark({ at: i, length: items.length });
                  remove(item);
                }}
              >
                Remove
              </MenuItem>
            </Menu>,
          )
        }
      </Reorder>
    </div>
  );
}

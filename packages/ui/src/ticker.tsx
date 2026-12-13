import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  type KeyboardEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { IconButton } from "./buttons.js";
import { useResultChange } from "./motion-preference.js";

export type TickerItem = {
  id: string;
  label: string;
  value: string;
  detail?: string;
};
function Reading({
  item,
  motion,
  announce,
}: {
  item: TickerItem;
  motion: boolean;
  announce?: boolean;
}) {
  const value = useResultChange<HTMLElement>(item.value, "receipt", motion);
  return (
    <li
      aria-live={announce ? "polite" : undefined}
      aria-atomic={announce || undefined}
    >
      <span>{item.label}</span>
      <strong ref={value}>
        <bdi dir="ltr">{item.value}</bdi>
      </strong>
      {item.detail && <span>{item.detail}</span>}
    </li>
  );
}

type Movement = "previous" | "next" | "first" | "last";

function edges(node: HTMLOListElement) {
  const distance = Math.abs(node.scrollLeft);
  const remaining = node.scrollWidth - node.clientWidth - distance;
  return { previous: distance > 1, next: remaining > 1 };
}

// Keep the reader's place as scores change. The rail moves only in direct
// response to a key, touch or button. Nothing rotates in the background.
export function Ticker({
  label,
  items,
  empty = "No results.",
  announce,
  motion = true,
}: {
  label: string;
  items: readonly TickerItem[];
  empty?: string;
  announce?: boolean;
  motion?: boolean;
}) {
  const id = useId();
  // Safari drops implicit list semantics when list markers are hidden.
  const semantics = { role: "list", "aria-label": label };
  const track = useRef<HTMLOListElement>(null);
  const [can, setCan] = useState({ previous: false, next: false });
  const count = items.length;
  useLayoutEffect(() => {
    const node = track.current;
    if (!node || !count) return;
    const refresh = () => {
      const current = edges(node);
      setCan((old) =>
        old.previous === current.previous && old.next === current.next
          ? old
          : current,
      );
    };
    refresh();
    const resize = new ResizeObserver(refresh);
    resize.observe(node);
    if (node.firstElementChild) resize.observe(node.firstElementChild);
    node.addEventListener("scroll", refresh);
    return () => {
      resize.disconnect();
      node.removeEventListener("scroll", refresh);
    };
  }, [count]);
  function move(where: Movement) {
    const node = track.current;
    const item = node?.firstElementChild;
    if (!node || !item) return;
    const sign = getComputedStyle(node).direction === "rtl" ? -1 : 1;
    const width = item.getBoundingClientRect().width;
    if (!width) return;
    const index = Math.round(Math.abs(node.scrollLeft) / width);
    const next =
      where === "first"
        ? 0
        : where === "last"
          ? count
          : index + (where === "next" ? 1 : -1);
    node.scrollTo({
      left: sign * Math.max(next, 0) * width,
      behavior: "instant",
    });
    setCan(edges(node));
  }
  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const key = event.key;
    if (key === "Home") move("first");
    else if (key === "End") move("last");
    else if (key === "ArrowRight" || key === "ArrowLeft")
      move((key === "ArrowLeft") === rtl ? "next" : "previous");
    else return;
    event.preventDefault();
  }
  return (
    <section className="ui-ticker">
      <div className="ui-ticker-heading">
        <strong>{label}</strong>
        {count > 1 && (can.previous || can.next) && (
          <div>
            <IconButton
              label="Previous result"
              aria-controls={id}
              aria-disabled={!can.previous}
              onKeyDown={navigate}
              onClick={can.previous ? () => move("previous") : undefined}
            >
              <ChevronLeft aria-hidden size={18} />
            </IconButton>
            <IconButton
              label="Next result"
              aria-controls={id}
              aria-disabled={!can.next}
              onKeyDown={navigate}
              onClick={can.next ? () => move("next") : undefined}
            >
              <ChevronRight aria-hidden size={18} />
            </IconButton>
          </div>
        )}
      </div>
      {count ? (
        <ol
          id={id}
          ref={track}
          {...semantics}
          tabIndex={count > 1 ? 0 : undefined}
          onKeyDown={navigate}
        >
          {items.map((item) => (
            <Reading
              key={item.id}
              item={item}
              motion={motion}
              announce={announce}
            />
          ))}
        </ol>
      ) : (
        <p>{empty}</p>
      )}
    </section>
  );
}

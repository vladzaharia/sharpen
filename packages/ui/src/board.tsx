import { Check } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  createContext,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { move, useChangeMotion } from "./motion.js";
import { Plate, type PlateState } from "./plate.js";

export type BoardPlace = {
  id: string;
  /** What the place is called, such as "Line 1, left wing". */
  place?: string;
  /** Written on the open place, such as LW. */
  position?: string;
  /** Null: nobody stands here. */
  name: string | null;
  /** Under an open place, what a press does there. Without it: Open. */
  word?: string;
  number?: string | null;
  letter?: "C" | "A" | "G";
  state?: Exclude<PlateState, "open">;
  /** The state in the reader's words, where the state's own word says something else. */
  said?: string;
  me?: boolean;
  /** Marked or chosen. Leave it out where a press only opens something. */
  pressed?: boolean;
  /** Why it cannot be used. It keeps its look, and a press says the reason. */
  blocked?: string;
};

const letters = { C: "captain", A: "alternate", G: "goalie" } as const;
const states: Record<NonNullable<BoardPlace["state"]>, string> = {
  here: "here",
  late: "late",
  out: "out",
  excused: "excused",
  asked: "asked",
  unmarked: "not marked",
};

/** A place and who stands on it, in words. */
export function placeWords(p: Omit<BoardPlace, "id">) {
  return [
    p.place,
    ...(p.name === null
      ? ["open"]
      : [
          p.name.trim() || "player",
          p.number?.trim(),
          p.me && "you",
          p.letter && letters[p.letter],
          p.state && (p.said ?? states[p.state]),
        ]),
  ]
    .filter(Boolean)
    .join(", ");
}

type Spot = { x: number; y: number };
const keys: Record<string, Spot> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
/** The place an arrow leads to: ahead, and as little to the side as can be. */
export function nextPlace(from: Spot, others: readonly Spot[], key: string) {
  const way = keys[key];
  if (!way) return -1;
  let best = -1;
  let least = Number.POSITIVE_INFINITY;
  others.forEach((to, index) => {
    const x = to.x - from.x;
    const y = to.y - from.y;
    const ahead = x * way.x + y * way.y;
    const aside = Math.abs(x * way.y + y * way.x);
    if (ahead < 4) return;
    const cost = ahead + aside * 3;
    if (cost < least) {
      least = cost;
      best = index;
    }
  });
  return best;
}

type Board = {
  tab: string | null;
  /** The place whose player is in the hand. */
  held: string | null;
  aim: string | null;
  refusal(id: string): string | undefined;
  movable: boolean;
  big: boolean;
};
const Context = createContext<Board | null>(null);

/** What makes any button a place of the board around it. */
export function useBoardSlot({
  id,
  name,
  place,
  blocked,
  pressed,
}: Pick<BoardPlace, "id" | "name" | "place" | "blocked" | "pressed">) {
  const board = useContext(Context);
  if (!board) return null;
  const reason = board.held === id ? undefined : (blocked ?? board.refusal(id));
  return {
    type: "button",
    tabIndex: board.tab === null || board.tab === id ? 0 : -1,
    "aria-pressed": pressed,
    "aria-disabled": reason ? true : undefined,
    "data-slot": id,
    "data-name": name ?? undefined,
    "data-place": place,
    "data-blocked": blocked,
    "data-grab": (board.movable && name !== null && !blocked) || undefined,
    "data-held": board.held === id || undefined,
    "data-aim": board.aim === id ? (reason ? "refused" : "open") : undefined,
    "data-refused": (board.held !== null && !!reason) || undefined,
  } as ButtonHTMLAttributes<HTMLButtonElement>;
}

export function BoardSlot(place: BoardPlace) {
  const { name, number, letter, state, me, position, pressed, word } = place;
  const said = place.said ?? (state && states[state]);
  const slot = useBoardSlot(place);
  const open = name === null;
  /** The letters of the longest word: a page may fit it to its place. */
  const longest = Math.max(
    0,
    ...(name ?? "").split(/\s+/).map((one) => one.length),
  );
  // With the room of a poster the letter stands beside the number and its word on its own line.
  const big = useContext(Context)?.big;
  const added =
    !open && state && state !== "here" && state !== "unmarked" ? said : null;
  const plate = useChangeMotion<HTMLSpanElement>(state ?? "none", "pop");
  return (
    <button {...slot} className="ui-board__slot" aria-label={placeWords(place)}>
      <span ref={plate} className="ui-board__plate" data-face="">
        <Plate
          number={number}
          name={name}
          letter={big ? undefined : letter}
          me={me}
          position={position}
          state={
            open
              ? "open"
              : state === "here"
                ? undefined
                : (state ?? (pressed === false ? "unmarked" : undefined))
          }
        />
        {!open && (state === "here" || (pressed && !state)) && (
          <span className="ui-board__tick">
            <Check aria-hidden />
          </span>
        )}
        {big && !open && letter && (
          <span className="ui-board__letter" aria-hidden="true">
            {letter}
          </span>
        )}
      </span>
      <span
        className="ui-board__name"
        aria-hidden="true"
        data-long={longest > 10 || undefined}
        style={{ "--long": longest } as CSSProperties}
      >
        {open ? (word ?? "Open") : name}
        {added && !big ? `, ${added}` : ""}
      </span>
      {added && big && (
        <span className="ui-board__said" aria-hidden="true">
          {added}
        </span>
      )}
    </button>
  );
}

export type BoardProps = {
  label: string;
  lines?: readonly { name?: string; places: readonly BoardPlace[] }[];
  size?: "big";
  /** Places of your own, made with `BoardSlot` or a line on the ice. */
  children?: ReactNode;
  onPress?(id: string): void;
  /** Somebody was put down in another place. */
  onMove?(from: string, to: string): void;
  /** Why a player cannot stand there. */
  refuse?(from: string, to: string): string | undefined;
};

/** The phone keeps the outer pixels for going back. */
const EDGE = 24;
const BEGIN = 9;
const REACH = 70;
const middle = (node: Element) => {
  const { left, top, width, height } = node.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

const slotsIn = (board: Element | null) => [
  ...(board?.querySelectorAll<HTMLElement>("[data-slot]") ?? []),
];
const slotIn = (board: Element | null, id: string | null) =>
  slotsIn(board).find((slot) => slot.dataset.slot === id);

/** People as numbers. One tab stop, the arrows go from place to place. With
 * `onMove`, a finger, the mouse or Space picks a player up. Where a press does
 * nothing else, it picks up as well. */
export function Board({
  label,
  lines,
  size,
  children,
  onPress,
  onMove,
  refuse,
}: BoardProps) {
  const root = useRef<HTMLFieldSetElement>(null);
  const why = useRef<HTMLParagraphElement>(null);
  const [tab, setTab] = useState<string | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  const [aim, setAim] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; at?: string } | null>(null);
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);

  const slots = () => slotsIn(root.current);
  const find = (id: string | null) => slotIn(root.current, id);
  const words = (id: string) => find(id)?.getAttribute("aria-label") ?? "";

  // The tab stop stays with a place that is still there.
  useLayoutEffect(() => {
    if (!find(tab)) setTab(slots()[0]?.dataset.slot ?? null);
    if (held !== null && !find(held)) setHeld(null);
  });
  // The reason stands under its place, inside the board.
  useLayoutEffect(() => {
    const note = why.current;
    const at = said?.at === undefined ? null : slotIn(root.current, said.at);
    if (!note || !at || !root.current) return;
    const box = root.current.getBoundingClientRect();
    const place = at.getBoundingClientRect();
    const half = note.offsetWidth / 2;
    const x = place.left + place.width / 2 - box.left;
    note.style.left = `${Math.max(0, Math.min(box.width - half * 2, x - half))}px`;
    note.style.top = `${place.bottom - box.top + 4}px`;
  }, [said]);

  const refusal = (from: string, id: string) =>
    id === from ? undefined : (find(id)?.dataset.blocked ?? refuse?.(from, id));

  const pick = (id: string) => {
    setHeld(id);
    setSaid({
      text: `Picked up ${words(id)}. Arrow keys choose a place, Enter puts down, Escape cancels.`,
    });
  };
  const cancel = () => {
    setHeld(null);
    setAim(null);
    setSaid({ text: "Put back" });
  };
  /** Returns whether the player stands somewhere now. */
  const put = (from: string, to: string) => {
    const reason = refusal(from, to);
    if (reason) {
      setSaid({ text: reason, at: to });
      return false;
    }
    const who = find(from)?.dataset.name ?? "";
    setHeld(null);
    setAim(null);
    if (from === to) {
      setSaid({ text: "Put back" });
      return true;
    }
    onMove?.(from, to);
    const there = find(to);
    setSaid({ text: `${who} moved. ${there?.dataset.place ?? ""}` });
    setTab(to);
    there?.focus({ preventScroll: true });
    return true;
  };

  const press = (id: string) => {
    if (held !== null) return void put(held, id);
    const slot = find(id);
    const reason = slot?.dataset.blocked;
    if (reason) return setSaid({ text: reason, at: id });
    setSaid(null);
    if (onPress) onPress(id);
    else if (slot?.dataset.grab) pick(id);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const slot = (event.target as Element).closest<HTMLElement>("[data-slot]");
    const id = slot?.dataset.slot;
    if (!slot || id === undefined) return;
    const { key } = event;
    if (key === "Escape" && held !== null) {
      event.preventDefault();
      event.stopPropagation();
      const from = held;
      cancel();
      setTab(from);
      find(from)?.focus();
      return;
    }
    if (key === " " && onMove) {
      event.preventDefault();
      if (event.repeat) return;
      if (held === null && slot.dataset.grab) pick(id);
      else press(id);
      return;
    }
    const all = slots().filter((other) => other.checkVisibility?.() !== false);
    const others = all.filter((other) => other !== slot);
    // At the end of a row, or in one column, left and right go on reading.
    const beside = { ArrowLeft: -1, ArrowRight: 1 }[key];
    const to =
      key === "Home"
        ? all[0]
        : key === "End"
          ? all.at(-1)
          : (others[nextPlace(middle(slot), others.map(middle), key)] ??
            (beside && all[all.indexOf(slot) + beside]));
    if (!to && !(key in keys)) return;
    event.preventDefault();
    if (!to) return;
    to.focus();
    const next = to.dataset.slot ?? null;
    setTab(next);
    if (held === null || next === null) return setSaid(null);
    const reason = refusal(held, next);
    setSaid(reason ? { text: reason, at: next } : null);
  };

  const onPointerDown = (event: PointerEvent) => {
    const slot = (event.target as Element).closest<HTMLElement>("[data-slot]");
    const from = slot?.dataset.slot;
    if (!slot?.dataset.grab || from === undefined || event.button) return;
    if (!event.isPrimary || held !== null) return;
    const { clientX, clientY, pointerId, pointerType } = event;
    if (
      pointerType !== "mouse" &&
      (clientX < EDGE || clientX > innerWidth - EDGE)
    )
      return;
    let hand: HTMLElement | null = null;
    let target: string | null = null;

    const lift = () => {
      const face = slot.querySelector("[data-face]") ?? slot;
      const box = face.getBoundingClientRect();
      hand = document.createElement("span");
      hand.className = "ui-board__hand";
      hand.setAttribute("aria-hidden", "true");
      if (slot.dataset.name) hand.dataset.name = slot.dataset.name;
      // The top layer is not cut by the slope of what the board stands in.
      hand.popover = "manual";
      hand.appendChild(face.cloneNode(true));
      hand.style.cssText = `left:${box.left}px;top:${box.top}px;--plate:${box.width}px;--sweater:${box.width}px`;
      slot.appendChild(hand);
      hand.showPopover();
      setSaid(null);
      setHeld(from);
    };
    const onMovePointer = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const x = e.clientX - clientX;
      const y = e.clientY - clientY;
      if (!hand && Math.hypot(x, y) < BEGIN) return;
      if (!hand) lift();
      if (hand) hand.style.transform = `translate(${x}px, ${y}px) scale(1.12)`;
      let near = REACH;
      let best: string | null = null;
      for (const other of slots()) {
        if (other === slot) continue;
        const at = middle(other);
        const far = Math.hypot(e.clientX - at.x, e.clientY - at.y);
        if (far < near) {
          near = far;
          best = other.dataset.slot ?? null;
        }
      }
      if (best !== target) {
        target = best;
        setAim(best);
      }
    };
    const end = (drop: boolean) => {
      window.removeEventListener("pointermove", onMovePointer);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onLost);
      window.removeEventListener("keydown", onEscape, true);
      stop.current = undefined;
      const carried = hand;
      hand = null;
      if (!carried) return;
      // Letting go of something carried is not a press on it.
      const halt = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
      };
      window.addEventListener("click", halt, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", halt, true));
      if (drop && target !== null && put(from, target)) return carried.remove();
      setAim(null);
      // Nobody is held any more; the place stays faint until they are back.
      setHeld(null);
      slot.toggleAttribute("data-returns", true);
      const transform = carried.style.transform;
      carried.style.transform = "";
      move(
        carried,
        {},
        { from: { transform }, spring: "settle" },
      ).finished.then(() => {
        carried.remove();
        slot.removeAttribute("data-returns");
      });
    };
    const onUp = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) end(true);
    };
    const onLost = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) end(false);
    };
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !hand) return;
      e.preventDefault();
      e.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", onMovePointer);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onLost);
    window.addEventListener("keydown", onEscape, true);
    stop.current = () => end(false);
  };

  return (
    <Context
      value={{
        tab,
        held,
        aim,
        movable: !!onMove,
        big: size === "big",
        refusal: (id) => (held === null ? undefined : refuse?.(held, id)),
      }}
    >
      <fieldset
        ref={root}
        className="ui-board"
        aria-label={label}
        data-size={size}
        data-carrying={held !== null || undefined}
        onClick={(event) => {
          const id = (event.target as Element).closest<HTMLElement>(
            "[data-slot]",
          )?.dataset.slot;
          if (id !== undefined) press(id);
        }}
        onFocus={(event) => {
          const id = event.target.dataset.slot;
          if (id !== undefined) setTab(id);
        }}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          // Firefox presses a button when Space comes up again.
          if (event.key === " " && onMove) event.preventDefault();
        }}
        onPointerDown={onPointerDown}
      >
        {lines?.map(({ name, places }, index) => (
          <div
            key={name ?? index}
            className="ui-board__line"
            {...(name && { role: "group", "aria-label": name })}
          >
            {name && (
              <span className="ui-board__title" aria-hidden="true">
                {name}
              </span>
            )}
            <div className="ui-board__places">
              {places.map((place) => (
                <BoardSlot key={place.id} {...place} />
              ))}
            </div>
          </div>
        ))}
        {children}
        {said?.at !== undefined && (
          <p ref={why} className="ui-board__why" aria-hidden="true">
            {said.text}
          </p>
        )}
        <span className="sr-only" role="status">
          {said?.text}
        </span>
      </fieldset>
    </Context>
  );
}

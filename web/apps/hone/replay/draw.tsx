// A Captain draws on the picture while the film stands still, and sends it. The
// pencil on the picture, the ice under the hand, and the tools in the console.
import { Pencil, Send, Trash2, Undo2 } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConfirmDialog } from "../../../../packages/ui/src";
import { LayerHome } from "../../../../packages/ui/src/layers";
import type { Point, Shape } from "../../../../src/team/coaching/clip-drawing";
import { SendDrawing } from "../review/clip-send";
import { type Sendable, sendable, unsent } from "../review/sendable";
import {
  begin,
  canUndo,
  choose,
  clear,
  draw as drawShape,
  drop,
  full,
  kindName,
  kinds,
  set,
  type Tool,
  underHand,
  undo,
} from "./draw-tool";
import { drawingOf, type Kind, paintDrawing } from "./drawing";
import { Drawings } from "./drawings";
import { type Eye, iceUnder } from "./eye";
import { type Colors, Ink } from "./ink";
import type { Desk } from "./use-desk";

/** Farther than this a press was a drag. */
const DRAG = 8;
/** The loupe's width, and how much larger it shows the ice. */
const LOUPE = 112;
const CLOSER = 2;

const near = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const tenthOf = (seconds: number) => Math.round(seconds * 10) / 10;

const heads: Record<Kind, ReactNode> = {
  arrow: (
    <>
      <path d="M6 27 36 9" />
      <path className="hone-draw__fill" d="M43 5 36.6 16.4 29.8 5.2Z" />
    </>
  ),
  circle: <ellipse cx="24" cy="16" rx="17" ry="11" />,
  line: <path d="M6 27 42 5" />,
};

function Icon({ kind }: { kind: Kind }) {
  return (
    <svg viewBox="0 0 48 32" aria-hidden="true">
      <g className="hone-draw__edge">{heads[kind]}</g>
      {heads[kind]}
    </svg>
  );
}

/** A Captain's key in the row of pictures. It keeps its place, and looks
 * disabled where nothing can be drawn and sent. */
export function DrawKey({
  off,
  open,
  press,
}: {
  off: boolean;
  /** The tool is open. */
  open: boolean;
  press(): void;
}) {
  return (
    <button
      type="button"
      className="hone-draw__key"
      aria-label="Draw"
      title="Draw"
      aria-keyshortcuts="D"
      aria-pressed={open}
      disabled={off}
      onClick={() => {
        if (!open) press();
      }}
    >
      <Pencil aria-hidden />
    </button>
  );
}

type Hold = {
  id: number;
  /** Where it went down, in the box. */
  p: Point;
  /** That place on the ice. */
  from: Point;
  /** A first place was there already. */
  first?: Point;
  moved: boolean;
  touch: boolean;
};

/** The film as it stands with the drawing on it, for the sheet that sends it. */
function filmStill(eye: Eye, shapes: Shape[], colors: Colors) {
  const look = eye.get();
  const from = eye.copy();
  if (look?.kind !== "film" || !from?.width) return;
  const to = document.createElement("canvas");
  to.width = from.width;
  to.height = from.height;
  const ctx = to.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(from, 0, 0);
  const scale = from.width / look.view.width;
  ctx.scale(scale, scale);
  paintDrawing(ctx, shapes, look.view, colors);
  return to;
}

/** A canvas that is there already, in a place of the page. */
export function Painted({ canvas }: { canvas: HTMLCanvasElement }) {
  return (
    <canvas
      width={canvas.width}
      height={canvas.height}
      ref={(to) => {
        to?.getContext("2d")?.drawImage(canvas, 0, 0);
      }}
    />
  );
}

/** Everything of the page the drawing stands on, and nothing in it answers. */
function usePageAsleep(room: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const view = on && room.current?.querySelector(".hone-room__view");
    if (!view) return;
    const slept: Element[] = [];
    for (
      let at: Element = view;
      at.parentElement && at !== document.body;
      at = at.parentElement
    )
      for (const one of at.parentElement.children)
        if (
          one !== at &&
          !one.hasAttribute("inert") &&
          !one.matches(
            "script, style, link, dialog, .shell-shell__side, .sr-only, [role=status], [aria-live], [data-drawing-keeps]",
          )
        ) {
          one.setAttribute("inert", "");
          one.setAttribute("data-asleep", "");
          slept.push(one);
        }
    return () => {
      for (const one of slept) {
        one.removeAttribute("inert");
        one.removeAttribute("data-asleep");
      }
    };
  }, [room, on]);
}

/** Whether one may draw now, and for whom. */
export function useSendable(on: boolean, seconds: number): Sendable[] {
  const of = useContext(Drawings);
  const data = of?.surface.data;
  const at = tenthOf(seconds);
  return useMemo(
    () =>
      on && of?.staff && of.game && data
        ? sendable(data, {
            game: of.game,
            at,
            ...(of.reel && { reel: of.reel }),
            ...(of.ask && { ask: of.ask }),
          })
        : [],
    [on, of?.staff, of?.game, of?.reel, of?.ask, data, at],
  );
}

/** The tool, for as long as it is open. */
export function useDraw({
  at,
  close,
  desk,
  eye,
  small,
  keys: byKeys,
}: {
  /** The second it stands on. Nothing: closed. */
  at?: number;
  close(): void;
  desk: Desk;
  eye: Eye;
  /** The rink from above with the drawing, small. */
  small(shapes: Shape[]): ReactNode;
  /** Opened by its key: the place moves by keys from the start. */
  keys: boolean;
}) {
  const of = useContext(Drawings);
  const on = at !== undefined;
  const slot = `${of?.reel}:${at}`;
  const [tool, change] = useState<Tool>(() => begin());
  const [opened, open] = useState<string>();
  const [asking, ask] = useState(false);
  const [sending, send] = useState<{ still?: HTMLCanvasElement }>();
  const [loupe, magnify] = useState<{ right: boolean }>();
  const pad = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const glass = useRef<HTMLDivElement>(null);
  const again = useRef(() => {});
  const hold = useRef<Hold>(undefined);
  /** The end of what is being drawn, on the ice. */
  const end = useRef<Point>(undefined);
  /** The place moved by keys, in shares of the picture. */
  const cursor = useRef<Point>([0.5, 0.6]);
  const keyed = useRef(false);
  const [tab, setTab] = useState(0);

  if ((on ? slot : undefined) !== opened) {
    open(on ? slot : undefined);
    if (on) {
      change(begin(of?.kept?.get(slot)));
      setTab(0);
    }
    ask(false);
    send(undefined);
    magnify(undefined);
  }
  // Kept until the page is left, or it is sent or discarded.
  const { shapes } = tool;
  useEffect(() => {
    if (opened === undefined) return;
    if (shapes.length) of?.kept?.set(opened, shapes);
    else of?.kept?.delete(opened);
  }, [opened, shapes, of?.kept]);

  const players = useSendable(on, at ?? 0);
  // The notices of the page lie under a film in full screen.
  const [note, setNote] = useState<string>();
  useEffect(() => {
    if (!note) return;
    const over = setTimeout(() => setNote(undefined), 4000);
    return () => clearTimeout(over);
  }, [note]);
  usePageAsleep(desk.room, on);

  const start = useEffectEvent(() => {
    keyed.current = byKeys;
    cursor.current = [0.5, 0.6];
    end.current = undefined;
    hold.current = undefined;
    pad.current?.scrollIntoView({ block: "nearest" });
    pad.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!on) return;
    start();
    const room = desk.room.current;
    return () => {
      // The pencil stands again only with the next drawing of the page.
      requestAnimationFrame(() =>
        room
          ?.querySelector<HTMLElement>(".hone-draw__key")
          ?.focus({ preventScroll: true }),
      );
    };
  }, [on, desk.room]);
  // The film runs again, or only the goalie is on screen: put away, and kept.
  const { playing } = desk.state;
  const net = !!desk.net?.netOnly;
  const leave = useEffectEvent(close);
  useEffect(() => {
    if (on && (playing || net)) leave();
  }, [on, playing, net]);

  const busy = !!sending || asking;
  const ready = () => on && !busy && eye.stands() && !desk.state.loading;

  function commit(from: Point, to: Point) {
    const next = drawShape(tool, from, to, eye.rink());
    end.current = undefined;
    if (next === tool) {
      again.current();
      return false;
    }
    change(next);
    return true;
  }
  /** Where the keys stand on the ice. */
  function aimed(): Point | null {
    const look = eye.get();
    const [x, y] = cursor.current;
    return look?.view.ice(x * look.view.width, y * look.view.height) ?? null;
  }
  function aim() {
    end.current = tool.first && (aimed() ?? undefined);
    again.current();
  }
  function press() {
    if (hold.current || !ready() || full(tool)) return;
    const place = aimed();
    if (!place) return;
    if (tool.first) commit(tool.first, place);
    else change(set(tool, place));
  }
  function cancel() {
    if (shapes.length) ask(true);
    else close();
  }
  function opens() {
    const box = pad.current;
    if (!box || !shapes.length || !unsent(players)) return;
    const style = getComputedStyle(box);
    send({
      still: filmStill(eye, shapes, {
        mark: style.getPropertyValue("--film-mark").trim(),
        edge: style.getPropertyValue("--film-mark-edge").trim(),
      }),
    });
  }
  const pick = (kind: Kind) => {
    end.current = undefined;
    if (!full(tool)) change(choose(tool, kind));
  };
  /** What the hand still holds is no shape any more. */
  const release = () => {
    hold.current = undefined;
    end.current = undefined;
    magnify(undefined);
  };
  const back = () => {
    release();
    change(undo(tool));
  };

  /** Every key on the page belongs to the tool while it is open. */
  function typed(
    event: Pick<
      KeyboardEvent,
      "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey" | "preventDefault"
    > & { target: EventTarget | null },
  ) {
    const { key, target } = event;
    if (busy || event.altKey || !(target instanceof Element)) return;
    if (target.closest("input, select, textarea, dialog, [role=dialog]"))
      return;
    const letter = key.length === 1 ? key.toLowerCase() : key;
    if (event.ctrlKey || event.metaKey) {
      if (letter !== "z" || event.shiftKey) return;
      event.preventDefault();
      back();
      return;
    }
    const button = target.closest("button, a");
    const move: Record<string, Point> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const step = move[key];
    if (step && !button) {
      event.preventDefault();
      if (hold.current) return;
      const look = eye.get();
      if (!look) return;
      const by = event.shiftKey ? 0.004 : 0.02;
      const wide = look.view.width / look.view.height;
      const [x, y] = cursor.current;
      const held = (n: number) => Math.min(1, Math.max(0, n));
      if (keyed.current)
        cursor.current = [
          held(x + step[0] * by),
          held(y + step[1] * by * wide),
        ];
      keyed.current = true;
      aim();
      return;
    }
    if ((key === "Enter" || key === " ") && !button) {
      event.preventDefault();
      keyed.current = true;
      press();
      return;
    }
    const does: Record<string, () => void> = {
      a: () => pick("arrow"),
      c: () => pick("circle"),
      l: () => pick("line"),
      f: desk.fullscreen,
      Escape: () => {
        release();
        if (tool.first) change(drop(tool));
        else cancel();
      },
    };
    const action = does[letter];
    if (!action) return;
    event.preventDefault();
    action();
  }

  const local = (event: PointerEvent): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return [event.clientX - box.x, event.clientY - box.y];
  };
  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button || hold.current) return;
    event.currentTarget.focus({ preventScroll: true });
    keyed.current = false;
    if (!ready() || full(tool)) return again.current();
    const p = local(event);
    const from = iceUnder(eye, p);
    if (!from) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const touch = event.pointerType === "touch";
    hold.current = {
      id: event.pointerId,
      p,
      from,
      ...(tool.first && { first: tool.first }),
      moved: false,
      touch,
    };
    end.current = from;
    if (!tool.first) change({ ...tool, first: from });
    if (touch) see(p);
    again.current();
  }
  function moves(event: PointerEvent<HTMLDivElement>) {
    const held = hold.current;
    const p = local(event);
    if (!held) {
      if (!tool.first || event.pointerType === "touch" || !eye.stands()) return;
      end.current = iceUnder(eye, p) ?? end.current;
      again.current();
      return;
    }
    if (held.id !== event.pointerId) return;
    if (!held.moved && near(held.p, p) > DRAG) {
      held.moved = true;
      if (held.first) change({ ...tool, first: held.from });
    }
    end.current = iceUnder(eye, p) ?? end.current;
    if (held.touch) see(p);
    again.current();
  }
  function up(event: PointerEvent<HTMLDivElement>) {
    const held = hold.current;
    if (held?.id !== event.pointerId) return;
    hold.current = undefined;
    magnify(undefined);
    const to = iceUnder(eye, local(event)) ?? end.current ?? held.from;
    if (held.moved) {
      if (!commit(held.from, to)) change(set(tool, held.from));
    } else if (held.first) {
      if (!commit(held.first, held.from))
        change({ ...tool, first: held.first });
    } else {
      end.current = undefined;
      change(set(tool, held.from));
    }
  }
  function lost(event: PointerEvent<HTMLDivElement>) {
    const held = hold.current;
    if (held?.id !== event.pointerId) return;
    hold.current = undefined;
    end.current = undefined;
    magnify(undefined);
    change({ ...tool, first: held.first });
  }

  /** What lies under the finger, in the corner it is not in. */
  const under = useRef<Point>([0, 0]);
  function see(p: Point) {
    under.current = p;
    const wide = pad.current?.clientWidth ?? 0;
    // It changes corners only when the finger comes to it.
    magnify((was) => {
      const right = was?.right
        ? !(p[0] > wide - LOUPE - 60 && p[1] < LOUPE + 60)
        : p[0] < LOUPE + 60 && p[1] < LOUPE + 60;
      return was?.right === right ? was : { right };
    });
    focus();
  }
  function focus() {
    const look = eye.get();
    const round = glass.current;
    const [x, y] = under.current;
    if (!look || !round) return;
    const ink = round.querySelector<HTMLCanvasElement>(".hone-draw__loupe-ink");
    const film = round.querySelector<HTMLCanvasElement>(
      ".hone-draw__loupe-film",
    );
    const dense = Math.min(3, devicePixelRatio || 1);
    const from = eye.copy();
    for (const one of [film, ink])
      if (one && one.width !== LOUPE * dense) {
        one.width = LOUPE * dense;
        one.height = LOUPE * dense;
      }
    /** From the corner of the picture. */
    const place = (ctx: CanvasRenderingContext2D) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, LOUPE * dense, LOUPE * dense);
      ctx.setTransform(
        CLOSER * dense,
        0,
        0,
        CLOSER * dense,
        (LOUPE / 2 - (x - look.x) * CLOSER) * dense,
        (LOUPE / 2 - (y - look.y) * CLOSER) * dense,
      );
    };
    const base = film?.getContext("2d");
    if (base) {
      place(base);
      if (look.kind === "film" && from)
        base.drawImage(from, 0, 0, look.view.width, look.view.height);
    }
    const ctx = ink?.getContext("2d");
    if (ctx) {
      place(ctx);
      const style = getComputedStyle(round);
      const colors = {
        mark: style.getPropertyValue("--film-mark").trim(),
        edge: style.getPropertyValue("--film-mark-edge").trim(),
      };
      paintDrawing(ctx, whole(), look.view, colors);
      over(ctx, colors);
    }
    const rink = round.querySelector<HTMLElement>(".hone-draw__loupe-rink");
    if (rink) {
      const world = desk.room.current?.querySelector(
        ".hone-room__over .hone-world",
      );
      if (look.kind !== "above" || !world) rink.replaceChildren();
      else if (!rink.firstChild) {
        const copy = world.cloneNode(true) as HTMLElement;
        copy.style.cssText = `position:absolute;inset:0;width:${look.view.width}px;height:${look.view.height}px`;
        rink.appendChild(copy);
      }
      rink.style.transform = `translate(${LOUPE / 2 - (x - look.x) * CLOSER}px, ${LOUPE / 2 - (y - look.y) * CLOSER}px) scale(${CLOSER})`;
    }
  }
  useEffect(() => {
    if (loupe) focus();
  });

  /** The shapes, and the one under the hand. */
  const whole = () => underHand(tool, end.current, eye.rink());
  function over(ctx: CanvasRenderingContext2D, colors: Colors) {
    const look = eye.get();
    if (!look) return;
    const ring = (at: Point, r: number, fill?: boolean) => {
      ctx.beginPath();
      ctx.arc(at[0], at[1], r, 0, Math.PI * 2);
      ctx.strokeStyle = colors.edge;
      ctx.lineWidth = 5;
      ctx.stroke();
      if (fill) {
        ctx.fillStyle = colors.mark;
        ctx.fill();
      } else {
        ctx.strokeStyle = colors.mark;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    };
    const first = tool.first && look.view.project(tool.first);
    if (first) ring(first, 5, true);
    if (keyed.current && !full(tool)) {
      const at: Point = [
        cursor.current[0] * look.view.width,
        cursor.current[1] * look.view.height,
      ];
      ring(at, 11);
      ring(at, 1.5, true);
    }
  }

  const live = useRef({ said: "", odd: false, past: tool.past });
  if (live.current.past !== tool.past || live.current.said !== tool.said)
    live.current = {
      said: tool.said,
      odd: !live.current.odd,
      past: tool.past,
    };

  // Said once the tool is closed: in full screen no toast lies over the film.
  if (!on)
    return {
      typed,
      pad: null,
      tools: null,
      sheet: note && (
        <p className="hone-draw__plate hone-draw__sent" role="status">
          {note}
        </p>
      ),
      shapes: undefined,
    };

  const stop = full(tool);
  type Key = {
    name: string;
    press(): void;
    keys?: string;
    off?: boolean;
    pressed?: boolean;
    className: string;
    icon?: ReactNode;
  };
  const buttons: Key[] = [
    ...kinds.map((kind, i) => ({
      name: kindName[kind],
      press: () => pick(kind),
      keys: "ACL"[i] ?? "",
      off: stop,
      pressed: tool.kind === kind,
      className: "hone-draw__kind",
      icon: <Icon kind={kind} />,
    })),
    {
      name: "Undo",
      press: back,
      keys: "Control+Z Meta+Z",
      off: !canUndo(tool),
      className: "hone-draw__plain",
      icon: <Undo2 aria-hidden />,
    },
    {
      name: "Clear",
      press: () => {
        release();
        change(clear(tool));
      },
      off: !shapes.length,
      className: "hone-draw__plain",
      icon: <Trash2 aria-hidden />,
    },
    { name: "Cancel", press: cancel, className: "hone-draw__plain" },
    {
      name: "Send clip",
      press: opens,
      off: !shapes.length || !unsent(players),
      className: "hone-draw__send",
      icon: <Send aria-hidden />,
    },
  ];
  function rove(event: KeyboardEvent) {
    const last = buttons.length - 1;
    const next = {
      ArrowRight: tab === last ? 0 : tab + 1,
      ArrowDown: tab === last ? 0 : tab + 1,
      ArrowLeft: tab ? tab - 1 : last,
      ArrowUp: tab ? tab - 1 : last,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setTab(next);
    bar.current?.querySelectorAll("button")[next]?.focus();
  }

  return {
    typed,
    pad: (
      <>
        <div
          ref={pad}
          className="hone-draw"
          role="application"
          aria-label="Ice"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
          tabIndex={0}
          aria-disabled={stop || undefined}
          onPointerDown={down}
          onPointerMove={moves}
          onPointerUp={up}
          onPointerCancel={lost}
          onContextMenu={(event) => event.preventDefault()}
          onBlur={() => {
            keyed.current = false;
            again.current();
          }}
        >
          <Ink eye={eye} shapes={whole} more={over} again={again} />
        </div>
        {loupe && (
          <div
            className="hone-draw__loupe"
            data-right={loupe.right || undefined}
            aria-hidden
            ref={glass}
          >
            <canvas className="hone-draw__loupe-film" />
            <div className="hone-draw__loupe-rink" inert />
            <canvas className="hone-draw__loupe-ink" />
          </div>
        )}
        {stop && <p className="hone-draw__plate">12 of 12</p>}
        <p className="sr-only" role="status" data-drawn-said>
          {tool.said}
          {live.current.odd && "\u00a0"}
        </p>
      </>
    ),
    tools: (
      <div className="hone-draw__tools">
        <div
          ref={bar}
          className="hone-draw__bar"
          role="toolbar"
          aria-label="Drawing"
          onKeyDown={rove}
        >
          {buttons.map(
            ({ name, press, keys, off, pressed, className, icon }, i) => (
              <button
                key={name}
                type="button"
                className={className}
                aria-pressed={pressed}
                aria-disabled={off || undefined}
                aria-keyshortcuts={keys || undefined}
                tabIndex={i === tab ? 0 : -1}
                onFocus={() => setTab(i)}
                onClick={() => {
                  if (!off) press();
                }}
              >
                {icon}
                <span>{name}</span>
              </button>
            ),
          )}
        </div>
      </div>
    ),
    sheet: (
      <LayerHome value={desk.wide ? desk.room.current : null}>
        {asking && (
          <ConfirmDialog
            title="Discard drawing?"
            confirm="Discard"
            cancel="Keep"
            tone="danger"
            onConfirm={() => {
              of?.kept?.delete(slot);
              ask(false);
              close();
            }}
            onClose={() => ask(false)}
          />
        )}
        {sending && of && (
          <SendDrawing
            surface={of.surface}
            players={players}
            first={of.ask?.player}
            over={desk.wide}
            drawing={drawingOf(at, shapes)}
            onClose={() => {
              send(undefined);
              requestAnimationFrame(() =>
                bar.current
                  ?.querySelector<HTMLElement>(".hone-draw__send")
                  ?.focus({ preventScroll: true }),
              );
            }}
            onSent={(said) => {
              if (desk.wide) setNote(said);
              of.kept?.delete(slot);
              send(undefined);
              close();
            }}
          >
            {sending.still ? <Painted canvas={sending.still} /> : small(shapes)}
          </SendDrawing>
        )}
      </LayerHome>
    ),
    shapes,
  };
}

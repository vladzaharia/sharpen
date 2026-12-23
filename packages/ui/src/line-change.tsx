import { Component, createRef, type MouseEvent, type ReactNode } from "react";
import { feel } from "./feel.js";
import { grab, type Motion, move, unseen, volumeOf } from "./motion.js";
import type { Leaving } from "./stack-state.js";
import { durations } from "./tokens.js";

/** Both begin with the press: the new one waits until the old one has given way,
 * or nobody would see it hop. */
export const HOP_DELAY = 210;
/** How far below its place it starts. The spring carries it a tenth past it. */
const HOP = 92;

/** How far an edge climbs for each pixel, 0 in the calm volume. */
export const climbOf = (element: Element) =>
  Number(getComputedStyle(element).getPropertyValue("--tan")) || 0;

let ridden: ((panel: Element) => void) | undefined;
/** For a special theme, which rides along with a line change. */
export function lineThrough(ride: typeof ridden): () => void {
  ridden = ride;
  return () => {
    if (ridden === ride) ridden = undefined;
  };
}

/** Rides out to the right along the slope. Its trailing edge leans without an
 * animated shape, which would cost every frame a paint: `field`, the one child
 * of `panel`, draws back under a fixed cut that starts outside it. */
export function leaveAlong(panel: HTMLElement, field: HTMLElement): Motion[] {
  if (volumeOf(panel) === "calm") return [move(panel, { opacity: 0 })];
  ridden?.(panel);
  const { offsetWidth: width, offsetHeight: height } = panel;
  const tan = climbOf(panel);
  const lean = Math.min(height * 0.16, width * 0.24);
  const along = (x: number) => `${x}px ${-x * tan}px`;
  // Above and below, the field's own edges cut it.
  panel.style.clipPath = `polygon(${lean * 0.1}px -10%, 200% -10%, 200% 110%, ${-lean * 1.1}px 110%)`;
  const timing = { ms: durations.leave };
  return [
    move(
      panel,
      [
        { translate: along(width * 0.12 + lean), offset: 0.4 },
        { translate: along(width + lean + 8) },
      ],
      timing,
    ),
    move(
      field,
      [{ translate: along(-lean), offset: 0.4 }, { translate: along(-lean) }],
      timing,
    ),
  ];
}

/** Makes a panel whole again that was on its way out. */
export function comeBack(panel: HTMLElement, field: Element | null) {
  for (const element of [panel, field]) if (element) grab(element);
  for (const name of ["clip-path", "block-size", "inline-size"])
    panel.style.removeProperty(name);
}

export const fadeOut = (element: HTMLElement) =>
  move(element, { opacity: 0 }, { ms: durations.layerOut });

/** Over the boards: up past its place by a few pixels, down, still. */
export const hopIn = (element: HTMLElement, delay = HOP_DELAY) =>
  move(
    element,
    { translate: "0px 0px" },
    {
      from: {
        translate: `0px ${Math.min(HOP, element.offsetHeight * 0.4)}px`,
      },
      spring: "hop",
      delay,
    },
  );

type Press = Pick<
  globalThis.MouseEvent,
  "detail" | "clientX" | "clientY" | "timeStamp" | "target"
>;
const ECHO_TIME = 380;
const ECHO_SPACE = 24;

/** The second press of two belongs to what has just left. It must never land
 * on what has come up under the finger, or on what the focus has moved to.
 * Any other press counts at once. */
export class Echo {
  private last = { x: 0, y: 0, at: Number.NEGATIVE_INFINITY };
  private heard: Press | null = null;
  private until = Number.NEGATIVE_INFINITY;
  private focus: Element | null = null;
  private seen: unknown = null;
  private mine: unknown = null;

  /** Listens for every press on the page. The one after a press that landed
   * somewhere else is not the second of two. */
  watch(page: EventTarget): () => void {
    page.addEventListener("click", this.sees, true);
    return () => page.removeEventListener("click", this.sees, true);
  }
  private sees = (press: unknown) => {
    if (press === this.seen) return;
    if (this.seen !== this.mine) this.until = Number.NEGATIVE_INFINITY;
    this.seen = press;
  };

  /** For a press, before it does anything. True when it is only an echo. */
  hears(press: Press): boolean {
    const { detail, clientX: x, clientY: y, timeStamp: at, target } = press;
    // React hands one press over once for each nested layer it stands in. The
    // time does not tell: both presses of a double tap can carry the same one.
    if (press === this.heard) return false;
    this.mine = press;
    if (at < this.until) {
      // A key has no place. It presses again where the focus has moved.
      const again = detail
        ? Math.hypot(x - this.last.x, y - this.last.y) <= ECHO_SPACE
        : this.focus !== null && target === this.focus;
      if (again) return true;
    }
    this.last = { x, y, at };
    this.heard = press;
    return false;
  }
  /** Something has just left, and the focus may have moved. */
  changed(at: number, focus: Element | null = null) {
    this.until = at - this.last.at < ECHO_TIME * 2 ? at + ECHO_TIME : at;
    this.focus = focus;
  }
}

export type LineChangeProps = {
  /** Names what is shown. A new one makes the change. */
  id: string;
  /** What has come, in a few words. Said once. */
  label: string;
  leaving?: Leaving;
  children: ReactNode;
};
type Shown = { id: string; children: ReactNode };
type State = Shown & { gone: Shown | null; turn: number };
type Before = { width: number; height: number; focused: boolean };

/** Two panels in one place. The old one leaves along the slope and the new one
 * hops in, whole and working from the first frame. For a change outside a
 * `Stack`, which does the same for its open job.
 *
 * A class, because only `getSnapshotBeforeUpdate` sees the page before React
 * changes it. */
export class LineChange extends Component<
  LineChangeProps,
  State,
  Before | null
> {
  state: State = {
    id: this.props.id,
    children: this.props.children,
    gone: null,
    turn: 0,
  };
  private root = createRef<HTMLDivElement>();
  private said = createRef<HTMLParagraphElement>();
  private running: Motion[] = [];
  private echo = new Echo();
  private unwatch?: () => void;

  static getDerivedStateFromProps(
    { id, children }: LineChangeProps,
    state: State,
  ): Partial<State> {
    if (id === state.id) return { children };
    return {
      id,
      children,
      gone: { id: state.id, children: state.children },
      turn: state.turn + 1,
    };
  }

  getSnapshotBeforeUpdate(_: LineChangeProps, { turn }: State): Before | null {
    const panel = this.root.current?.querySelector<HTMLElement>(
      ":scope > :not([data-gone])",
    );
    if (turn === this.state.turn || !panel) return null;
    return {
      width: panel.offsetWidth,
      height: panel.offsetHeight,
      focused: panel.contains(document.activeElement),
    };
  }

  componentDidUpdate(_: LineChangeProps, __: State, before: Before | null) {
    const root = this.root.current;
    if (!before || !root) return;
    const { turn } = this.state;
    for (const motion of this.running) motion.stop();
    const [old, now] = root.querySelectorAll<HTMLElement>(":scope > *");
    if (!old || !now) return;
    comeBack(now, now.firstElementChild);
    if (before.focused) now.focus({ preventScroll: true });
    else if (this.said.current)
      this.said.current.textContent = this.props.label;
    this.echo.changed(performance.now(), before.focused ? now : null);
    const rest = () =>
      this.setState((state) => (state.turn === turn ? { gone: null } : null));
    const field = old.firstElementChild;
    if (unseen() || !(field instanceof HTMLElement)) return rest();
    old.style.blockSize = `${before.height}px`;
    old.style.inlineSize = `${before.width}px`;
    if (this.props.leaving === "withdrawn") this.running = [fadeOut(old)];
    else {
      feel("light", root);
      this.running = [...leaveAlong(old, field), hopIn(now)];
    }
    void Promise.all(this.running.map(({ finished }) => finished)).then(rest);
  }

  componentDidMount() {
    this.unwatch = this.echo.watch(window);
  }

  componentWillUnmount() {
    this.unwatch?.();
    for (const motion of this.running) motion.stop();
  }

  private hears = (event: MouseEvent) => {
    if (!this.echo.hears(event.nativeEvent)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  render() {
    const { id, children, gone } = this.state;
    return (
      <>
        <div
          className="ui-line-change"
          ref={this.root}
          onClickCapture={this.hears}
        >
          {gone && (
            <div
              className="ui-line-change__panel"
              data-gone=""
              inert
              aria-hidden
              key={gone.id}
            >
              <div>{gone.children}</div>
            </div>
          )}
          <section
            className="ui-line-change__panel"
            aria-label={this.props.label}
            tabIndex={-1}
            key={id}
          >
            <div>{children}</div>
          </section>
        </div>
        <p className="sr-only" role="status" ref={this.said} />
      </>
    );
  }
}

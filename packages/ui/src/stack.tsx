import {
  Children,
  Component,
  cloneElement,
  createContext,
  createRef,
  isValidElement,
  type JSX,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  use,
  useId,
} from "react";
import { onResize } from "./climb.js";
import { feel } from "./feel.js";
import { byHand, intoView, scrollOn, topOf } from "./in-view.js";
import { climbOf, comeBack, Echo, fadeOut, leaveAlong } from "./line-change.js";
import { grab, type Motion, move, unseen, volumeOf } from "./motion.js";
import { type Paint, paintProps } from "./paint.js";
import { givePosters, posterGave } from "./poster.js";
import {
  type Form,
  follow,
  type Leaving,
  type Place,
  placeOf,
  type Scene,
} from "./stack-state.js";
import {
  type Line,
  type OpenLine,
  type OpenLineProps,
  StripArt,
  StripLine,
  stripProps,
} from "./strip.js";
import { durations } from "./tokens.js";
import { wearOf } from "./wear.js";

export type BlockProps = {
  id: string;
  paint: Paint;
  quiet?: boolean;
  /** Something in it waits: the person's answer, or the end of what is on. */
  bar?: "answer" | "underway";
  /** Dressed by a special theme like an accent field, whatever it is painted.
   * `trim` keeps the paint, as a signal does, and wears only the theme's band
   * and picture. */
  dress?: boolean | "trim";
  /** Its one line while it waits: the job. */
  shut: Line;
  /** Its one line while it is open: the event. */
  opened?: OpenLine;
  /** Stays above the open one, so its facts never leave the screen. */
  pinned?: boolean;
  /** A further thing of the block above: a screen may draw it as a line under that one. */
  line?: boolean;
  heading?: "h2" | "h3";
  /** A picture such as `FaceOff`, from the upper edge down. The line of the
   * open block lies over it, in white. */
  cover?: ReactNode;
  /** The name by which a tour finds the line of this job. */
  tour?: string;
  /** A second mark for a tour while the block is open, on parts of its line. */
  openMark?: OpenLineProps["mark"];
  children: ReactNode;
};
type Kid = ReactElement<BlockProps>;
type Job = { id: string; pinned?: boolean; kid: Kid };

type Seat = Place & {
  alone?: boolean;
  gone?: boolean;
  press?: (id: string) => void;
};
/** Without a stack around it, a block is open and the only one. */
const solo: Seat = {
  form: "open",
  first: true,
  last: true,
  only: true,
  alone: true,
};
const Seat = createContext(solo);

/** One job: its line, and what it opens. The last thing in it stands at its foot. */
export function Block({
  id,
  paint,
  quiet,
  bar,
  dress,
  line: under,
  shut,
  opened = shut,
  heading: Heading = "h2",
  cover,
  tour,
  openMark,
  children,
}: BlockProps) {
  const { form, first, last, only, alone, gone, press } = use(Seat);
  const own = useId();
  const open = form === "open";
  const line = open ? { ...opened, art: undefined } : shut;
  const covered = open && Boolean(cover);
  const words = (
    <StripLine
      sign={line.sign}
      name={line.name}
      fact={line.fact}
      mark={open ? openMark : undefined}
    />
  );
  return (
    <div
      {...paintProps(paint, quiet)}
      className="ui-stack__block"
      data-job={id}
      data-wear={wearOf(id)}
      data-form={form}
      data-bar={bar}
      data-dress={dress === "trim" ? "trim" : dress ? "" : undefined}
      data-first={first ? "" : undefined}
      data-last={last ? "" : undefined}
      data-alone={alone ? "" : undefined}
      data-line={under ? "" : undefined}
      data-gone={gone ? "" : undefined}
      data-cover={covered ? "" : undefined}
      inert={gone}
      aria-hidden={gone}
    >
      <div className="ui-stack__field">
        <div className="ui-stack__inside">
          <Heading
            {...stripProps(form, { art: line.art, paint, quiet, last })}
            data-night={covered ? "" : undefined}
          >
            {only || !press ? (
              <span
                className="ui-strip__press"
                id={own}
                tabIndex={-1}
                data-tour={tour}
              >
                {words}
              </span>
            ) : (
              <button
                type="button"
                className="ui-strip__press"
                id={own}
                aria-expanded={open}
                aria-controls={open ? `${own}body` : undefined}
                data-tour={tour}
                onClick={() => press(id)}
              >
                {words}
              </button>
            )}
            <StripArt art={line.art} />
          </Heading>
          {covered && <div className="ui-stack__cover">{cover}</div>}
          {open && (
            <section
              className="ui-stack__body"
              id={`${own}body`}
              aria-labelledby={own}
            >
              {children}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export type StackProps = {
  /** Names the list of jobs. */
  label: string;
  /** The open job, or `null` while all are shut. When it is no longer there,
   * the next one opens by itself. */
  open: string | null;
  /** The job whose line was pressed, or `null` when the open one was pressed
   * to shut it. A state setter will do. */
  onOpen(id: string | null): void;
  /** The open job can be shut even when it is the only one. */
  shuts?: boolean;
  /** How the open job leaves when it is no longer among the children. */
  leaving?: Leaving;
  /** For a list in a fixed order: the open one is brought into view, and what
   * stands above it keeps its place. `ready` is false while rows are still
   * coming. `left` is the one a reader comes back to, who is put where they
   * were. */
  inView?: { ready: boolean; left?: string };
  /** The shut lines keep the form they have while all are shut, so no line
   * changes size or colour when another opens. They stay in the order given,
   * and `pinned` says nothing. A line whose element is the same one as before
   * is not rendered again. */
  steady?: boolean;
  /** In rank. */
  children: ReactNode;
};

type Seen = {
  top: number;
  bottom: number;
  /** Where its line begins. */
  line: number;
  form: Form;
  index: number;
  /** How it looked, for a block that folds up: what comes next covers it. */
  picture?: HTMLElement;
};
type Before = {
  blocks: Map<string, Seen>;
  /** What had the focus in here. */
  focus: HTMLElement | null;
  /** The job of the last press, when that press left the focus nowhere, as it
   * does in Safari. */
  held: string | null;
};

const block = (root: Element, id: string) =>
  root.querySelector<HTMLElement>(`:scope > [data-job="${CSS.escape(id)}"]`);
const fieldOf = (item: Element) => item.firstElementChild as HTMLElement;
const insideOf = (item: Element) =>
  fieldOf(item).firstElementChild as HTMLElement;
const pressOf = (item: Element) =>
  item.querySelector<HTMLElement>(".ui-strip__press");

/** A picture of a block, on which the next one comes up. */
function picture(item: HTMLElement): HTMLElement {
  const copy = item.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.ariaHidden = "true";
  copy.dataset.floor = "";
  delete copy.dataset.job;
  for (const node of copy.querySelectorAll("[id], [name], [autofocus], [src]"))
    for (const name of node.localName === "img"
      ? ["id"]
      : ["id", "name", "autofocus", "src"])
      node.removeAttribute(name);
  // A copied video would load again and a copied canvas is empty.
  const moving = "canvas, video";
  const copies = copy.querySelectorAll<HTMLElement>(moving);
  for (const [index, node] of item
    .querySelectorAll<HTMLCanvasElement | HTMLVideoElement>(moving)
    .entries()) {
    const still = document.createElement("canvas");
    still.className = node.className;
    still.style.cssText = node.style.cssText;
    still.width = node.offsetWidth;
    still.height = node.offsetHeight;
    if (still.width && still.height)
      still.getContext("2d")?.drawImage(node, 0, 0, still.width, still.height);
    copies[index]?.replaceWith(still);
  }
  return copy;
}

/** Within half a screen of what can be seen. */
const near = ({ top, bottom }: { top: number; bottom: number }) =>
  bottom > -innerHeight / 2 && top < innerHeight * 1.5;

/** Every block by its job, found in one pass. */
const blocksOf = (root: HTMLElement) =>
  new Map(
    [...root.querySelectorAll<HTMLElement>(":scope > [data-job]")].map(
      (item) => [item.dataset.job, item],
    ),
  );

/** The jobs of one person, one of them open. Who leaves and who comes is read
 * from the children, so nobody calls a function for a move.
 *
 * A class, because only `getSnapshotBeforeUpdate` sees the page before React
 * changes it. */
export class Stack extends Component<StackProps, Scene<Job>, Before | null> {
  state: Scene<Job> = { jobs: [], open: null, gone: [], turn: -1 };
  private root = createRef<HTMLElement>();
  private said = createRef<HTMLParagraphElement>();
  private running: Motion[] = [];
  private echo = new Echo();
  private unwatch?: () => void;
  private pressed: { job: string | null; at: number } | null = null;
  private release?: () => void;
  /** The job that a press asked for, the one that was last brought into view,
   * and the frame that waits to do it. */
  private asked: string | null = null;
  /** The seat of each job as last drawn. The same seat again renders nothing. */
  private seats = new Map<string, Seat>();
  private sighted: string | null = null;
  private frame = 0;

  static getDerivedStateFromProps(
    { children, open, leaving, steady }: StackProps,
    state: Scene<Job>,
  ) {
    const jobs = Children.toArray(children).flatMap((kid) =>
      isValidElement<BlockProps>(kid)
        ? [
            {
              id: kid.props.id,
              pinned: kid.props.pinned,
              kid: bare(kid),
            },
          ]
        : [],
    );
    const before = state.turn < 0 ? null : state;
    return follow(before, jobs, open, leaving, steady);
  }

  componentDidMount() {
    this.unwatch = this.echo.watch(window);
    const root = this.root.current;
    if (!root) return;
    this.fit();
    let seen = "";
    let size = "";
    this.release = onResize(root, () => {
      // A strip under the header takes room without a change of width.
      const head = getComputedStyle(root).getPropertyValue("--head");
      const window = `${root.offsetWidth} ${innerHeight}`;
      const now = `${window} ${head}`;
      // Another window, a phone folded open or turned: nothing of the last one counts.
      if (seen && seen !== now) this.fit(size !== window);
      seen = now;
      size = window;
    });
    void document.fonts?.ready.then(() => this.root.current && this.fit());
    this.sighted = this.props.inView?.left ?? null;
    this.sight();
  }

  getSnapshotBeforeUpdate(_: StackProps, before: Scene<Job>) {
    const { turn, jobs, open } = before;
    const root = this.root.current;
    if (turn === this.state.turn || !root) return null;
    const drawn = !unseen() && volumeOf(root) !== "calm";
    const blocks = new Map<string, Seen>();
    const items = blocksOf(root);
    const pictured = drawn ? this.folding(before) : undefined;
    for (const [index, { id }] of jobs.entries()) {
      const item = items.get(id);
      if (!item) continue;
      const { top, bottom } = item.getBoundingClientRect();
      const seen = near({ top, bottom });
      const inside = seen || id === this.state.open ? insideOf(item) : null;
      const line = inside ? inside.getBoundingClientRect().top : top;
      const pad = inside
        ? Number.parseFloat(getComputedStyle(inside).paddingTop)
        : 0;
      blocks.set(id, {
        top,
        bottom,
        line: line + pad,
        form:
          id === open
            ? "open"
            : open === null || this.props.steady
              ? "stripe"
              : "shut",
        index,
        picture: seen && pictured?.has(id) ? picture(item) : undefined,
      });
    }
    const active = document.activeElement;
    const nowhere = active === document.body || active === root;
    const { pressed } = this;
    return {
      blocks,
      focus:
        !nowhere && active instanceof HTMLElement && root.contains(active)
          ? active
          : null,
      held:
        nowhere && pressed && performance.now() - pressed.at < 4000
          ? pressed.job
          : null,
    };
  }

  /** Those that stood in their full paint and are one line now, or a stripe,
   * where the one that opens has to pass. */
  private folding(before: Scene<Job>) {
    const { jobs, open } = this.state;
    const order = before.jobs.map((job) => job.id);
    const above =
      !this.props.steady && before.open === null && open !== null
        ? order.slice(0, Math.max(0, order.indexOf(open)))
        : [];
    const folds = new Set(before.open === null ? above : [before.open]);
    const stay = new Set(jobs.map((job) => job.id));
    for (const id of folds) if (id === open || !stay.has(id)) folds.delete(id);
    return folds;
  }

  componentDidUpdate(_: StackProps, was: Scene<Job>, before: Before | null) {
    const root = this.root.current;
    const { jobs, open, gone, turn } = this.state;
    // Once shut it comes into view again. Not yet drawn is not shut.
    if (was.open !== null && this.state.open === null) this.sighted = null;
    if (!before || !root) return this.sight();
    for (const motion of this.running) motion.stop();
    this.running = [];
    for (const old of root.querySelectorAll(":scope > [data-floor]"))
      old.remove();
    const items = blocksOf(root);
    for (const { id } of jobs) {
      const item = items.get(id);
      if (!item) continue;
      comeBack(item, fieldOf(item));
      grab(insideOf(item));
      item.style.removeProperty("z-index");
      item.style.removeProperty("top");
    }
    const line = gone.find(({ how }) => how === "line");
    this.fit();
    // The top of what has opened is where the eye goes. News about what is
    // already open leaves the reader where they are.
    if (this.props.inView) {
      if (open !== was.open) this.hold(root, before);
    } else if (
      open !== null &&
      open !== was.open &&
      root.getBoundingClientRect().top < 0
    )
      root.scrollIntoView({ block: "start", behavior: "instant" });
    this.sight();
    const moved = this.keepFocus(root, before);
    if (gone.length) this.echo.changed(performance.now(), moved);

    if (unseen() || !before.blocks.size) return this.rest(turn);
    if (volumeOf(root) === "calm") this.running = this.quietly(root, before);
    else {
      root.dataset.moving = "";
      this.running = this.play(root, before);
      if (line) feel("light", root);
    }
    void Promise.all(this.running.map(({ finished }) => finished)).then(() =>
      this.rest(turn),
    );
  }

  componentWillUnmount() {
    this.release?.();
    this.unwatch?.();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const motion of this.running) motion.stop();
  }

  /** Whatever a press opens, the lines above it keep their place, and it comes
   * whole into view in the same move. */
  private hold(root: HTMLElement, { blocks }: Before) {
    const { jobs, open } = this.state;
    const item = open !== null && this.asked === open && block(root, open);
    this.asked = null;
    const head = item && item.querySelector<HTMLElement>(".ui-strip");
    if (!head) return;
    const edge = topOf(root);
    for (const { id } of jobs) {
      const was = blocks.get(id);
      const stands = was && was.line >= edge && block(root, id);
      if (!stands) continue;
      const inside = insideOf(stands);
      const line =
        inside.getBoundingClientRect().top +
        Number.parseFloat(getComputedStyle(inside).paddingTop);
      scrollOn(root, line - was.line);
      break;
    }
    intoView(head, item, "instant");
    // Brought once: what grows while the move runs does not scroll it again.
    if (this.props.inView?.ready) this.sighted = open;
  }

  /** The open one comes into view once it is drawn and nothing moves any more. */
  private sight() {
    const { open } = this.state;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (!this.props.inView?.ready || open === null || open === this.sighted)
      return;
    const frame = requestAnimationFrame(async () => {
      const root = this.root.current;
      if (!root) return;
      // Its own moves and those of what it stands in. One that follows the
      // scroll never ends.
      const moves = root.getAnimations({ subtree: true });
      for (let up = root.parentElement; up; up = up.parentElement)
        moves.push(...up.getAnimations());
      await Promise.allSettled(
        moves
          .filter(
            (one) =>
              // A paused one never finishes either.
              one.playState === "running" &&
              one.timeline === document.timeline &&
              one.effect?.getComputedTiming().iterations !== Infinity,
          )
          .map((one) => one.finished),
      );
      // Something newer waits by now.
      if (this.frame !== frame || this.state.open !== open) return;
      const item = block(root, open);
      const head = item?.querySelector<HTMLElement>(".ui-strip");
      if (!item || !head) return;
      this.sighted = open;
      if (!byHand) intoView(head, item);
    });
    this.frame = frame;
  }

  /** Everything stands. What has left goes, now that nothing moves. */
  private rest(turn: number) {
    const root = this.root.current;
    if (!root || turn !== this.state.turn) return;
    delete root.dataset.moving;
    for (const old of root.querySelectorAll(":scope > [data-floor]"))
      old.remove();
    for (const item of root.querySelectorAll<HTMLElement>(
      ":scope > [data-job]",
    ))
      item.style.removeProperty("z-index");
    if (this.state.gone.length)
      this.setState((state) => (state.turn === turn ? { gone: [] } : null));
  }

  /** A poster gives way a little when the last line would leave the screen. */
  private fit(anew = false) {
    const root = this.root.current;
    const { open } = this.state;
    const item = root && open !== null && block(root, open);
    if (!root || !item) return;
    const gave = !anew && posterGave(item);
    givePosters(item, 0);
    const over =
      root.offsetHeight - Number.parseFloat(getComputedStyle(root).minHeight);
    if (over > 0) givePosters(item, over, gave);
  }

  /** What had the focus keeps it. When it is gone, the line of the open job
   * takes it, and says by itself what has come. Without a focus to move, the
   * name is said once. */
  private keepFocus(
    root: HTMLElement,
    { focus, held }: Before,
  ): HTMLElement | null {
    const { jobs, open, gone } = this.state;
    const said = this.said.current;
    if (said) said.textContent = "";
    const target = jobs.find(({ id }) => id === open) ?? jobs[0];
    const stays = focus && root.contains(focus) && !focus.closest("[inert]");
    if (stays && focus !== document.activeElement)
      focus.focus({ preventScroll: true });
    if (
      (focus && !stays) ||
      (held !== null && gone.some(({ job }) => job.id === held))
    ) {
      const item = target && block(root, target.id);
      const to = item ? pressOf(item) : root;
      to?.focus({ preventScroll: true });
      return to;
    }
    if (gone.length && said && target) {
      const { shut, opened = shut } = target.kid.props;
      const { name } = open === null ? shut : opened;
      said.textContent = typeof name === "string" ? name : shut.name;
    }
    return null;
  }

  private play(root: HTMLElement, { blocks }: Before): Motion[] {
    const { jobs, open, gone } = this.state;
    const box = root.getBoundingClientRect();
    const rise = root.offsetWidth * climbOf(root);
    const line = gone.some(({ how }) => how === "line");
    const taken =
      !line && gone.some(({ job }) => blocks.get(job.id)?.form === "open");
    const now = open === null ? undefined : blocks.get(open);
    const opening = open !== null && now?.form !== "open";
    const motions: Motion[] = [];

    // One read of every place, then only writes.
    const drawn = blocksOf(root);
    const items = jobs.flatMap(({ id }, index) => {
      const item = drawn.get(id);
      if (!item) return [];
      const place = item.getBoundingClientRect();
      const was = blocks.get(id);
      // What nobody sees move does not move: a long list costs no more than a
      // short one.
      if (id !== open && !near(place) && !(was && near(was))) return [];
      const inside = insideOf(item);
      const pad = Number.parseFloat(getComputedStyle(inside).paddingTop);
      return [{ id, index, item, inside, place, pad, was }];
    });
    const old = gone.flatMap(({ job, how }) => {
      const item = block(root, job.id);
      const was = blocks.get(job.id);
      return item && was ? [{ item, was, how }] : [];
    });

    const floor = root.firstChild;
    for (const { picture, top, bottom } of blocks.values()) {
      if (!picture) continue;
      picture.style.top = `${top - box.top}px`;
      picture.style.blockSize = `${bottom - top}px`;
      root.insertBefore(picture, floor);
      // Gone before anything passes its place and swings back.
      motions.push(
        move(picture, { opacity: 0 }, { ms: durations.fade, delay: 180 }),
      );
    }
    for (const { item, was, how } of old) {
      item.style.top = `${was.top - box.top}px`;
      item.style.blockSize = `${was.bottom - was.top}px`;
      item.style.zIndex = how === "line" ? "5" : "4";
    }

    // Where the left end of an upper edge stands. The first one is level.
    const edgeOf = ({ top }: { top: number }, index: number) =>
      top + (index ? rise : 0);
    for (const { id, index, item, inside, place, pad, was } of items) {
      const isOpen = id === open;
      const below = box.bottom - place.top;
      if (isOpen && line) {
        // It stands in its place at once, under the one that leaves: nothing
        // that can be pressed moves.
        item.style.zIndex = "1";
        continue;
      }
      if (isOpen && opening && taken) {
        // Somebody took the open one away: this one stood behind it.
        item.style.zIndex = "1";
        motions.push(
          move(
            inside,
            { opacity: 1 },
            {
              from: { opacity: 0 },
              ms: durations.layerOut,
              delay: durations.fade,
            },
          ),
        );
        continue;
      }
      if (isOpen && opening) {
        // Its whole field rises out of its own strip, and its foot uncovers
        // what has changed places with it.
        item.style.zIndex = "2";
        // Chosen from elsewhere, it comes from the near edge of the screen.
        const seen = was && near(was);
        const way = was ? edgeOf(was, was.index) - edgeOf(place, index) : below;
        const edge = seen
          ? way
          : Math.max(-innerHeight, Math.min(innerHeight, way));
        const words = seen ? was.line - (place.top + pad) - edge : 0;
        const timing = { spring: "settle", ms: durations.open } as const;
        motions.push(
          move(item, { translate: "0px 0px" }, { from: at(edge), ...timing }),
        );
        if (Math.abs(words) > 0.5)
          motions.push(
            move(
              inside,
              { translate: "0px 0px" },
              { from: at(words), ...timing },
            ),
          );
        continue;
      }
      item.style.zIndex =
        !was || (opening && now && was.index < now.index) ? "1" : "3";
      // What becomes one line folds up at its foot, unless it stays on top.
      const folds =
        was &&
        was.form !== "shut" &&
        open !== null &&
        (index > 0 || was.index > 0);
      const from = !was
        ? below
        : folds
          ? was.bottom - place.bottom
          : edgeOf(was, was.index) - edgeOf(place, index);
      // A stripe above the one that opens waits in its place, which is covered.
      if (was?.picture && was.form === "stripe") continue;
      if (Math.abs(from) < 0.5) continue;
      motions.push(
        move(
          item,
          { translate: "0px 0px" },
          {
            from: at(from),
            spring: "settle",
            ms: opening ? durations.open : durations.reorder,
            delay: line ? 60 : 0,
          },
        ),
      );
    }
    for (const { item, how } of old)
      motions.push(
        ...(how === "line" ? leaveAlong(item, fieldOf(item)) : [fadeOut(item)]),
      );
    return motions;
  }

  /** Calm: what is new fades in, what has left fades out. */
  private quietly(root: HTMLElement, { blocks }: Before): Motion[] {
    const { open, gone } = this.state;
    const box = root.getBoundingClientRect();
    const now =
      open !== null && blocks.get(open)?.form !== "open" && block(root, open);
    return [
      ...gone.flatMap(({ job }) => {
        const item = block(root, job.id);
        const was = blocks.get(job.id);
        if (!item || !was) return [];
        item.style.top = `${was.top - box.top}px`;
        item.style.blockSize = `${was.bottom - was.top}px`;
        item.style.zIndex = "5";
        return [fadeOut(item)];
      }),
      ...(now
        ? [move(insideOf(now), { opacity: 1 }, { from: { opacity: 0 } })]
        : []),
    ];
  }

  /** A job's seat, the very same object while nothing about it changes. */
  private seat(id: string, next: Seat): Seat {
    const known = this.seats.get(id);
    const same =
      known &&
      known.form === next.form &&
      known.first === next.first &&
      known.last === next.last &&
      known.only === next.only &&
      known.gone === next.gone;
    if (same) return known;
    this.seats.set(id, next);
    return next;
  }

  private press = (id: string) => {
    const next = id === this.state.open ? null : id;
    this.asked = next;
    this.props.onOpen(next);
  };

  private hears = (event: MouseEvent<HTMLElement>) => {
    if (this.echo.hears(event.nativeEvent)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const at = event.target instanceof Element ? event.target : null;
    this.pressed = {
      job: at?.closest<HTMLElement>("[data-job]")?.dataset.job ?? null,
      at: performance.now(),
    };
  };

  render(): JSX.Element {
    const { jobs, gone, open } = this.state;
    const { steady, shuts } = this.props;
    const form = (place: Place) =>
      steady && place.form === "shut" ? "stripe" : place.form;
    const seats = [
      ...gone.map(({ job, place }) => ({
        job,
        place: { ...place, form: form(place), gone: true },
      })),
      ...jobs.map((job) => {
        const place = placeOf(this.state, job.id);
        const only = place.only && !shuts;
        return { job, place: { ...place, form: form(place), only } };
      }),
    ];
    return (
      <section
        className="ui-stack"
        aria-label={this.props.label}
        data-list={open === null ? "" : undefined}
        data-steady={steady ? "" : undefined}
        tabIndex={-1}
        ref={this.root}
        onClickCapture={this.hears}
      >
        {seats.map(({ job, place }) => (
          <Seat
            value={this.seat(job.id, { ...place, press: this.press })}
            key={job.id}
          >
            {job.kid}
          </Seat>
        ))}
        <p className="sr-only" role="status" ref={this.said} key="said:" />
      </section>
    );
  }
}

/** A copy without the key, the same one for the same element, so that React
 * leaves a line alone whose element it already has. */
const clones = new WeakMap<Kid, Kid>();
const bare = (kid: Kid): Kid => {
  const known = clones.get(kid);
  if (known) return known;
  const copy = cloneElement(kid, { key: null });
  clones.set(kid, copy);
  return copy;
};

const at = (y: number) => ({ translate: `0px ${y}px` });

import { useBlocker } from "@tanstack/react-router";
import { ArrowLeft, List, X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  type Ref,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Action } from "../../packages/ui/src/actions-row";
import { Button, IconButton } from "../../packages/ui/src/buttons";
import { placed } from "../../packages/ui/src/climb";
import { layerOpener } from "../../packages/ui/src/focus-guards";
import { HeldScope } from "../../packages/ui/src/held";
import { topLayer, watchLayers } from "../../packages/ui/src/layer-stack";
import {
  ConfirmDialog,
  LayerBase,
  LayerHome,
  Sheet,
} from "../../packages/ui/src/layers";
import { type Paint, paintProps } from "../../packages/ui/src/paint";
import { PageSheet } from "../apps/page-actions";
import { usePane } from "./frame";
import { useBackCloses, useLayer, useSideQuestion } from "./layers";
import side from "./side.css?url";
import { Styles } from "./styles";
import { focusWhenShown } from "./title-focus";
import { useTyped } from "./typed";

type Spot = "pane" | "sheet";
type Caret = HTMLInputElement | HTMLTextAreaElement;

const SCROLLER = ".layer-body,.shell-side__rest";

/** Puts `node` at the end of `parent`. `moveBefore` keeps focus, selection and what runs; where
 * it is missing, or one end is off the page, the node is taken out and put in again. */
function transfer(parent: Element, node: Element) {
  const target = parent as Element & {
    moveBefore?(node: Node, before: Node | null): void;
  };
  if (target.moveBefore && parent.isConnected && node.isConnected)
    target.moveBefore(node, null);
  else parent.appendChild(node);
}

/** One element that lives as long as what is drawn in it, and stands in the side pane or in a
 * sheet. What a person did in it is remembered while it happens: by the time a turn is drawn,
 * the old place may already be hidden, and a hidden field has no focus and no scroll. */
function holder() {
  const own = document.createElement("div");
  own.className = "shell-side__own";
  let focused: HTMLElement | null = null;
  let top = 0;
  let scroller: Element | null = null;
  const inner = new Map<Element, number>();
  let closed = false;
  const scrolled = () => {
    if (scroller?.checkVisibility()) top = scroller.scrollTop;
  };
  own.addEventListener("focusin", (event) => {
    focused = event.target as HTMLElement;
  });
  own.addEventListener("focusout", (event) => {
    // Left by the person, not hidden or taken out under them.
    const from = event.target as HTMLElement;
    queueMicrotask(() => {
      if (from.isConnected && from.checkVisibility() && focused === from)
        if (!own.contains(document.activeElement)) focused = null;
    });
  });
  own.addEventListener(
    "scroll",
    (event) => {
      const at = event.target as Element;
      if (at.checkVisibility()) inner.set(at, at.scrollTop);
    },
    true,
  );
  return {
    own,
    focused: () => focused,
    forget() {
      top = 0;
      focused = null;
      inner.clear();
    },
    /** Closed by the person: what comes next is an entrance, not a turn. */
    close() {
      closed = true;
      focused = null;
    },
    take(slot: Element) {
      if (own.parentNode === slot) return;
      const turned = own.parentNode !== null && !closed;
      closed = false;
      const field = own.contains(document.activeElement)
        ? (document.activeElement as HTMLElement)
        : focused;
      const caret = field as Caret | null;
      const range =
        caret && typeof caret.selectionStart === "number"
          ? ([
              caret.selectionStart,
              caret.selectionEnd ?? caret.selectionStart,
              caret.selectionDirection ?? "none",
            ] as const)
          : null;
      scrolled();
      // A section coming from the page has no panel offset to restore.
      const at = scroller ? top : null;
      const nested = [...inner];
      scroller?.removeEventListener("scroll", scrolled);
      transfer(slot, own);
      placed(own);
      scroller = slot.closest(SCROLLER);
      scroller?.addEventListener("scroll", scrolled, { passive: true });
      if (!turned) return;
      const restore = () => {
        if (!own.isConnected) return;
        if (field && own.contains(field)) {
          field.focus({ preventScroll: true });
          if (range) caret?.setSelectionRange(...range);
        }
        if (scroller && at !== null) scroller.scrollTop = at;
        for (const [node, y] of nested) node.scrollTop = y;
        // Someone writing at the end keeps that line, however short the new place.
        if (field instanceof HTMLTextAreaElement)
          if (range?.[1] === field.value.length)
            field.scrollTop = field.scrollHeight;
        top = at ?? 0;
      };
      restore();
      // Again, after the new place has given its own focus. A turn is not an entrance.
      requestAnimationFrame(() => {
        for (const animation of document.getAnimations()) {
          // One that never ends, such as a spinner, cannot be brought to its end.
          if (animation.effect?.getComputedTiming().endTime === Infinity)
            continue;
          const target = (animation.effect as KeyframeEffect | null)?.target;
          if (target?.closest(".sheet-viewport,.scrim,[data-leaving]"))
            animation.finish();
        }
        restore();
      });
    },
  };
}

/** Where the content stands now. The old place stays until the new one has taken it, so the
 * element moves from one to the other without leaving the page. */
function useMoving(wanted: Spot | null) {
  const [held] = useState(holder);
  const [placed, setPlaced] = useState(wanted);
  const slots = useRef<Partial<Record<Spot, Element>>>({});
  const latest = useRef(wanted);
  latest.current = wanted;
  const arrive = useCallback(
    (spot: Spot, node: Element) => {
      slots.current[spot] = node;
      if (latest.current !== spot) return;
      held.take(node);
      setPlaced(spot);
    },
    [held],
  );
  const pane = useCallback(
    (node: HTMLDivElement | null) => {
      if (node) arrive("pane", node);
      else delete slots.current.pane;
    },
    [arrive],
  );
  const sheet = useCallback(
    (node: HTMLDivElement | null) => {
      if (node) arrive("sheet", node);
      else delete slots.current.sheet;
    },
    [arrive],
  );
  useLayoutEffect(() => {
    const slot = wanted && slots.current[wanted];
    if (slot) arrive(wanted, slot);
    else if (!wanted) setPlaced(null);
  }, [wanted, arrive]);
  return {
    held,
    placed,
    pane,
    sheet,
    in: (spot: Spot) => wanted === spot || (wanted !== null && placed === spot),
  };
}

/** The pane of this frame, and after it is gone the one it was, until the content has left it. */
function useLastPane() {
  const { pane } = usePane();
  const last = useRef(pane);
  if (pane) last.current = pane;
  return {
    wide: useAfterQuestion(pane !== null),
    pane: pane ?? last.current,
  };
}

/** Narrowed under an open question, it counts as wide until that is answered: a sheet that
 * came now would stand over the question. */
function useAfterQuestion(wide: boolean) {
  const [held, setHeld] = useState(wide);
  useLayoutEffect(() => {
    if (wide || !topLayer()) return setHeld(wide);
    return watchLayers(() => {
      if (!topLayer()) setHeld(false);
    });
  }, [wide]);
  return wide || held;
}

/** A page whose list keeps its width puts what an opened line touches behind "Details"
 * at every width where nothing stands beside the list already. */
export const SideInSheet = createContext(false);

/** A place in a page's own pane. What a line of that page touches stands there, under what the
 * pane holds, and takes nothing away. */
export const SideUnder = createContext<HTMLElement | null>(null);

/** What the open thing touches: the third pane from 1100 px, below that a sheet behind
 * "Details". `of` names the thing; another one starts at its top. */
export function Touches({
  of,
  title,
  opener = "Details",
  paint = "accent",
  fact,
  news = false,
  waiting = false,
  beside = false,
  below = false,
  tour,
  children,
}: {
  of: string;
  title: string;
  /** The word on what opens it below the width of the pane. */
  opener?: string;
  paint?: Paint;
  fact?: ReactNode;
  /** What stands above "Details" is not read yet and would push it down. */
  waiting?: boolean;
  /** Something in it is new. The button of a phone shows a dot. */
  news?: boolean;
  /** The tour anchor on "Details", which leads to the step's own control in the sheet. */
  tour?: string;
  /** It is no one thing's details: it stands in the pane, and below that width there is
   * nothing to open. */
  beside?: boolean;
  /** At smaller widths keep the same content below the main item. */
  below?: boolean;
  children: ReactNode;
}) {
  const { quiet: open } = usePane();
  // What leaves keeps its "Details" where it stood; the next one draws its own. Known in the
  // first draw: a button that moved out of the row afterwards would shorten the page under a scroll.
  const [kept, keep] = useState<HTMLElement | null>(null);
  const gone = (place: HTMLElement | null | undefined) =>
    !!place?.closest("[data-gone]");
  const quiet = gone(kept) ? kept : gone(open) ? null : (open ?? null);
  if (quiet !== kept) keep(quiet);
  const last = useLastPane();
  const inSheet = useContext(SideInSheet);
  const wide = last.wide && !inSheet;
  const pane = inSheet ? null : last.pane;
  const under = useContext(SideUnder);
  const details = useLayer("details");
  const at = useMoving(wide ? "pane" : below || details.open ? "sheet" : null);
  const [scrolled, setScrolled] = useState(false);
  // A stop of Tab only while there is something to scroll to.
  const [scrolls, setScrolls] = useState(false);
  const column = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const watch = new ResizeObserver(() =>
      setScrolls(node.scrollHeight > node.clientHeight + 1),
    );
    for (const part of [node, ...node.children]) watch.observe(part);
    return () => watch.disconnect();
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another thing starts afresh
  useLayoutEffect(() => {
    at.held.forget();
    const scroller = at.held.own.closest(SCROLLER);
    if (scroller) scroller.scrollTop = 0;
  }, [of]);
  const opened = useRef(details.open);
  useLayoutEffect(() => {
    // Turned wide, it closes as well, and that is no leaving.
    if (opened.current && !details.open && !wide) at.held.close();
    opened.current = details.open;
  }, [details.open, wide, at.held]);
  const was = useRef(wide);
  useLayoutEffect(() => {
    if (wide === was.current) return;
    was.current = wide;
    // In the pane it shows the same. Narrower again, someone at work in it stays with it.
    if (wide) details.close();
    else if (!below && at.held.focused()) details.show();
  }, [wide, below, details.show, details.close, at.held]);

  const button = (
    <Button
      variant="quiet"
      data-tour={tour}
      data-tour-through={tour && ""}
      aria-haspopup="dialog"
      onClick={details.show}
    >
      {opener}
    </Button>
  );
  return (
    <>
      <Styles href={side} />
      {createPortal(
        <div key={of} className="shell-side__slot">
          {children}
        </div>,
        at.held.own,
      )}
      {!wide &&
        !waiting &&
        !beside &&
        !below &&
        (quiet
          ? createPortal(
              <Action
                className="shell-side__news"
                data-news={news || undefined}
                data-tour={tour}
                data-tour-through={tour && ""}
                aria-label={news ? `${opener}, new announcement` : undefined}
                sign={<List aria-hidden="true" />}
                aria-haspopup="dialog"
                onClick={details.show}
              >
                {opener}
              </Action>,
              quiet,
            )
          : button)}
      {pane &&
        at.in("pane") &&
        under &&
        createPortal(
          <section aria-label={title}>
            <div className="shell-side__slot" ref={at.pane} />
          </section>,
          under,
        )}
      {pane &&
        at.in("pane") &&
        !under &&
        createPortal(
          <section
            className="shell-side shell-side--touches"
            aria-label={title}
          >
            <div
              className="shell-side__rest stack"
              ref={column}
              tabIndex={scrolls ? 0 : undefined}
              data-scrolled={scrolled || undefined}
              onScroll={(event) =>
                setScrolled(event.currentTarget.scrollTop > 6)
              }
            >
              <div className="shell-side__slot" ref={at.pane} />
            </div>
          </section>,
          pane,
        )}
      {at.in("sheet") && below && (
        <div className="shell-side__slot" ref={at.sheet} />
      )}
      {at.in("sheet") && !below && (
        <PageSheet
          title={title}
          paint={paint}
          fact={fact}
          className="shell-side--sheet"
          onClose={details.close}
        >
          <div className="shell-side__slot" ref={at.sheet} />
        </PageSheet>
      )}
    </>
  );
}

/** Leaves the task for what the caller does next, after asking about typed words. */
export type Leaving = (next: () => void) => void;

/** The address holds what is drawn inside, so Back needs nothing from it. The value says whether
 * a step to another side takes it away. */
export const Addressed = createContext<false | ((to: string) => boolean)>(
  false,
);

export type TaskProps = {
  title: string;
  onClose: () => void;
  paint?: Paint;
  /** What the title names, before it. */
  sign?: ReactNode;
  /** One step in: the arrow in the place of the sign, and the name of what it leads to. */
  back?: { to: string; onClick: () => void };
  fact?: ReactNode;
  /** The title as a link, to whom or what it names. It holds the words of `title`. */
  titleLink?: ReactNode;
  /** The buttons that finish it. A submit button names its form. */
  footer?: ReactNode;
  busy?: boolean;
  /** Whether closing would lose something. Without it, the typed fields are compared. */
  unsaved?: boolean;
  /** Filled with the way out for something that would take this task's place. */
  leaving?: Ref<Leaving>;
  /** Also asks before a link beside the pane takes the page away. Needs the router. */
  links?: boolean;
  /** Stands there unasked, as the page arrives: the focus stays where the page put it. */
  unasked?: boolean;
  className?: string;
  /** The task that stands over this one. It comes once this one is there, so it is on top for a
   * keyboard and a screen reader too, also when a link opens both. */
  over?: ReactNode;
  /** What draws the sheet. A task in the address has Share link in it without a word. */
  sheet?: typeof Sheet;
  /** A form or Settings: it stands in the address, but is nothing to share. */
  unshared?: boolean;
  /** Stands before Close in the pane. A `sheet` of its own brings the same to the sheet. */
  tools?: ReactNode;
  children: ReactNode;
};

/** A task brings its stylesheets with it. The first time, the commit waits for them: the wait is
 * the task's own, or React would hide the page under it and the reading place would be lost. */
export function Task(props: TaskProps) {
  return (
    <Suspense fallback={null}>
      <HeldScope>
        <TaskFrame {...props} />
      </HeldScope>
    </Suspense>
  );
}

/** A link beside the pane leaves the page without closing the task, and so does picking
 * another server, which is a button: both are asked about here. A step the task takes itself,
 * as after a save, is neither. */
function LinkQuestion({
  own,
  stays,
  unsaved,
}: {
  own: HTMLElement;
  stays: () => boolean | Promise<boolean>;
  unsaved: () => boolean;
}) {
  const link = useRef(false);
  useEffect(() => {
    const note = ({ target }: Event) => {
      link.current =
        target instanceof Element &&
        !own.contains(target) &&
        !!target.closest("a[href]");
    };
    document.addEventListener("click", note, true);
    return () => document.removeEventListener("click", note, true);
  }, [own]);
  useBlocker({
    enableBeforeUnload: unsaved,
    shouldBlockFn: ({ current, next }) =>
      link.current ||
      (current.search as { guild?: string }).guild !==
        (next.search as { guild?: string }).guild
        ? stays()
        : false,
  });
  return null;
}

/** Where the last task that stood gives the focus back to. A task that opens with nothing
 * pressed, after a part loading or from the title of the one before, goes back there too. */
let handed: ReturnType<typeof layerOpener> | undefined;

/** Something to do and finish: a sheet below 1100 px, above it the side pane, over `Touches`. */
function TaskFrame({
  title,
  onClose,
  paint = "accent",
  sign,
  back,
  fact,
  titleLink,
  footer,
  busy = false,
  unsaved,
  leaving,
  links,
  unasked = false,
  className,
  over,
  sheet,
  unshared,
  tools,
  children,
}: TaskProps) {
  // What opens over this one comes a commit later: in the pane too, the keys and Back go by the
  // order the two came in.
  const [ran, setRan] = useState(false);
  useEffect(() => setRan(true), []);
  const last = useLastPane();
  const { pane } = last;
  // Over a film in full screen the pane is not seen.
  const home = useContext(LayerHome);
  const wide = last.wide && !home;
  const at = useMoving(wide ? "pane" : "sheet");
  // A sheet hides what is around it once it is drawn, and would hide a layer that opened with it.
  const [sheetStands, setSheetStands] = useState(false);
  const stands = at.in("sheet") ? sheetStands : ran;
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  // As a layer remembers it: from a menu, back to what opened the menu.
  const [opener] = useState((): ReturnType<typeof layerOpener> => {
    const own = layerOpener();
    const before = handed;
    return (near) => own(near) ?? before?.(near);
  });
  useLayoutEffect(() => {
    handed = opener;
  }, [opener]);
  const inPane = at.placed === "pane" && wide;
  const typed = useTyped(at.held.own);
  const [asking, setAsking] = useState<{ next: () => void }>();
  const ask = (next: () => void) => {
    // The dialog gives the focus back to what has it now.
    at.held.focused()?.focus({ preventScroll: true });
    setAsking({ next });
  };
  const through = (next: () => void) => {
    if (!(unsaved ?? typed())) return next();
    ask(next);
    return false;
  };
  /** Escape, Back, a press outside and Close. Unsaved words are asked about first. */
  const leave = () => through(onClose);
  /** A step that takes the side away is waiting: true keeps it. */
  const answer = useRef<((stays: boolean) => void) | null>(null);
  const settle = (stays: boolean) => {
    const waiting = answer.current;
    answer.current = null;
    waiting?.(stays);
    return !!waiting;
  };
  // While busy it stays, and Back keeps its place.
  const addressed = useContext(Addressed);
  const Layer = sheet ?? (addressed && !unshared ? PageSheet : Sheet);
  useBackCloses(inPane && !addressed && !unasked, () =>
    busy ? false : leave(),
  );
  useSideQuestion(!!addressed, (to) => {
    if (addressed && !addressed(to)) return false;
    if (busy) return true;
    if (!(unsaved ?? typed())) return false;
    ask(onClose);
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
    });
  });
  useEffect(
    () => () => {
      answer.current?.(true);
    },
    [],
  );

  const latest = useRef({ busy, leave, through });
  useLayoutEffect(() => {
    latest.current = { busy, leave, through };
  });
  useImperativeHandle(
    leaving,
    () => (next) => {
      if (!latest.current.busy) latest.current.through(next);
    },
    [],
  );
  const discard = asking && (
    <ConfirmDialog
      title="Discard changes?"
      tone="danger"
      confirm="Discard"
      cancel="Keep editing"
      onClose={() => {
        setAsking(undefined);
        settle(true);
      }}
      onConfirm={() => {
        setAsking(undefined);
        // A waiting step goes on by itself.
        if (!settle(false)) asking.next();
      }}
    />
  );
  useEffect(() => {
    if (!inPane) return;
    // Under the search the task is inert, and the key is the search's. Asked before it
    // closes, which wakes the task again.
    let behind = false;
    const look = () => {
      behind = !!pane?.closest("[inert]");
    };
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || behind) return;
      // A dialog, a menu or an open list takes it first.
      if (
        document.querySelector(
          "[role=dialog],[role=alertdialog],[role=menu]",
        ) ||
        document.querySelector("[role=listbox][data-open]")
      )
        return;
      if (!latest.current.busy) latest.current.leave();
    };
    window.addEventListener("keydown", look, true);
    document.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("keydown", look, true);
      document.removeEventListener("keydown", close);
    };
  }, [inPane, pane]);

  // Opened in the pane, the title has the focus, or the way out of a refused read;
  // a sheet gives its own.
  const [takes] = useState(wide && !unasked);
  useLayoutEffect(() => {
    const title = heading.current;
    if (!takes || !title) return;
    return focusWhenShown(title);
  }, [takes]);
  // Another part of what is open took the pressed row with it: the new title has the focus.
  // A header's card that led here gives the focus back to its button as it goes: a frame later
  // that has happened.
  const titled = useRef(title);
  const turn = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (titled.current === title) return;
    titled.current = title;
    if (!inPane && !turn.current) return;
    const give = () => {
      const now = document.activeElement;
      // One step in, the way back is the first thing to reach. A sheet's own title takes none.
      if (turn.current && (now === document.body || now?.matches(".sheet")))
        return turn.current.focus({ preventScroll: true });
      if (!inPane) return;
      if (now === document.body || now?.closest(".shell-header__button"))
        heading.current?.focus({ preventScroll: true });
    };
    // A sheet that lost the pressed row takes the focus itself, later in the same frame.
    let frame = requestAnimationFrame(() => {
      give();
      frame = requestAnimationFrame(give);
    });
    return () => cancelAnimationFrame(frame);
  }, [title, inPane]);
  useLayoutEffect(
    () => () => {
      // Closed: back to what was pressed, unless something else has the focus by now.
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if (at.held.own.isConnected && now && at.held.own.contains(now)) {
          if (!at.held.own.closest("[data-leaving]")) return;
        } else if (now !== document.body && !now?.closest("[data-leaving]"))
          return;
        opener()?.focus({ preventScroll: true });
      });
    },
    [opener, at.held],
  );

  const lead = back && (
    <IconButton
      ref={turn}
      label={`Back to ${back.to}`}
      variant="quiet"
      disabled={busy}
      onClick={back.onClick}
    >
      <ArrowLeft size={24} aria-hidden />
    </IconButton>
  );
  return (
    <>
      <Styles href={side} />
      {pane &&
        at.in("pane") &&
        createPortal(
          <section
            className={`shell-side shell-side--task ${className ?? ""}`}
            aria-labelledby={id}
            data-tour-pane=""
          >
            <header
              className="layer-heading"
              data-edge=""
              {...paintProps(paint)}
            >
              {lead ||
                (sign && (
                  <span className="layer-sign" aria-hidden>
                    {sign}
                  </span>
                ))}
              <h2 id={id} tabIndex={-1} ref={heading}>
                {titleLink ?? title}
              </h2>
              {fact && <span className="layer-fact">{fact}</span>}
              {tools}
              <IconButton
                label="Close"
                variant="quiet"
                disabled={busy}
                onClick={leave}
              >
                <X size={21} aria-hidden />
              </IconButton>
            </header>
            <div className="layer-body stack">
              <div className="shell-side__slot" ref={at.pane} />
            </div>
            {footer && <footer className="layer-footer">{footer}</footer>}
          </section>,
          pane,
        )}
      {at.in("sheet") && (
        <Layer
          title={title}
          titleContent={
            titleLink && <p className="shell-side__title">{titleLink}</p>
          }
          paint={paint}
          sign={sign}
          lead={lead}
          fact={fact}
          onStand={setSheetStands}
          footer={footer}
          busy={busy}
          addressed={!!addressed}
          className={`shell-side--sheet ${addressed ? "shell-side--tall" : ""} ${className ?? ""}`}
          onClose={leave}
        >
          <div className="shell-side__slot" ref={at.sheet} />
          {discard}
        </Layer>
      )}
      {!at.in("sheet") && discard}
      {links && inPane && (
        <LinkQuestion
          own={at.held.own}
          stays={() => {
            if (busy || !(unsaved ?? typed())) return false;
            ask(onClose);
            return new Promise<boolean>((resolve) => {
              answer.current = resolve;
            });
          }}
          unsaved={() => unsaved ?? typed()}
        />
      )}
      {over && ran && <LayerBase value={stands}>{over}</LayerBase>}
      {/* After the section, so that a task opened with it lies over it. */}
      {/* A task inside a side's body keeps its own entry for Back. */}
      {createPortal(
        <LayerBase value={stands}>
          <Addressed value={false}>{children}</Addressed>
        </LayerBase>,
        at.held.own,
      )}
    </>
  );
}

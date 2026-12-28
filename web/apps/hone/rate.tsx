import { ThumbsDown, ThumbsUp, X } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import {
  Button,
  Chips,
  clearToasts,
  Field,
  Form,
  IconButton,
  Popover,
  toast,
} from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import {
  COMMENT,
  type RateKind,
  type Rating,
  type RatingChange,
  REASONS,
  type Reason,
  type Verdict,
} from "../../../src/team/coaching/rating-types";
import { ApiError, embedded } from "../../client";
import { signInHref } from "../../hosts";
import { useSignal } from "../../offline/signal";
import { useMedia } from "../../shell/standing";
import { FilmStyles } from "./film/styles";
import mark from "./mark.css?url";
import css from "./rate.css?url";

export type { Rating, Reason, Verdict };
export type Change = RatingChange;
export type Kind = RateKind;
type Send = (change: Change) => Promise<boolean>;

const LABELS: Record<Reason, string> = {
  notMe: "Not me",
  didntHappen: "Didn’t happen",
  notUseful: "Not useful",
  wrongTeam: "Wrong team",
  wrongPosition: "Wrong position",
};

/** The rating as it is after a write. */
function after(rating: Rating | undefined, change: Change): Rating | undefined {
  const { verdict } = change;
  if (!verdict) return undefined;
  const reason =
    verdict === "up"
      ? undefined
      : change.reason === undefined
        ? rating?.reason
        : (change.reason ?? undefined);
  const noted = change.comment === undefined ? rating?.noted : true;
  return { verdict, ...(reason && { reason }), ...(noted && { noted }) };
}

/** Whether later writes say again all that this one said, so its failure is moot. */
const replaced = (change: Change, later: Change[]) =>
  later.length > 0 &&
  (change.reason === undefined ||
    later.some(
      (next) => next.reason !== undefined || next.verdict !== change.verdict,
    )) &&
  (change.comment === undefined ||
    later.some((next) => next.comment !== undefined || !next.verdict));

/** What a page says when the session is over: the way in, in a new tab, so what
 * was typed stays. */
const signIn = (scope: string, back: () => void) =>
  embedded
    ? { label: "Reload", run: () => location.reload() }
    : {
        label: "Sign in",
        run: () => {
          window.open(
            signInHref(location.pathname + location.search, location),
            "_blank",
            "noopener,noreferrer",
          );
          addEventListener("focus", () => clearToasts(scope), { once: true });
          back();
        },
      };

/** Which review a key is of, whatever its words are now. */
const reviewOf = (key: string | undefined) =>
  key?.startsWith("review:") ? key.split(".", 2).join(".") : undefined;

const CHANGED = "This review has changed. Rate it again";

type Draft = { about: string; words: string; rating: Rating };

/** What was typed and not saved, by reader and answer. In memory only, so a
 * page that a refused read replaced finds it again. */
const drafts = new Map<string, Draft>();

/** Whose typed words a team's page keeps. Nobody's, where the page does not
 * say who is signed in. */
export const readerOf = (guild: string, team: string, person?: string) =>
  person ? `${guild}:${person}:${team}` : undefined;

/** Drops what anyone but the signed-in person typed in this server. */
export function forgetDrafts(guild: string, person?: string) {
  for (const slot of drafts.keys())
    if (
      slot.startsWith(`${guild}:`) &&
      !(person && slot.startsWith(`${guild}:${person}:`))
    )
      drafts.delete(slot);
}

type Answer = {
  /** The read this was last taken from, and what the server has taken since. */
  from: unknown;
  held: Rating | undefined;
  /** Writes under way, oldest first. */
  waiting: { change: Change }[];
  last: Promise<unknown>;
};

/** What the reader did with the answers that stood in one place. Each answer's
 * writes go one after the other, so the server ends on what is shown. */
export function createRatings(reader?: string) {
  const answers = new Map<string, Answer>();
  const listeners = new Set<() => void>();
  let here: string | undefined;
  let open = false;
  let turn = 0;
  /** The question found again is not asked until its thumbs are on screen. */
  let unseen = false;
  /** The answer the question is about, and what is written there and not saved. */
  let about: string | undefined;
  let words = "";
  let version = 0;
  const changed = () => {
    version++;
    for (const listener of listeners) listener();
  };
  const answer = (key: string) => {
    let one = answers.get(key);
    if (!one) {
      one = {
        from: undefined,
        held: undefined,
        waiting: [],
        last: Promise.resolve(),
      };
      answers.set(key, one);
    }
    return one;
  };
  const shown = (one: Answer) =>
    one.waiting.reduce((rating, { change }) => after(rating, change), one.held);
  /** Whether the question can stand here. One with words in it stays when the
   * review gets other words. */
  const holds = (key: string) =>
    key === about ||
    (!!words.trim() && !!reviewOf(key) && reviewOf(key) === reviewOf(about));
  const slot = (key: string) => `${reader} ${reviewOf(key) ?? key}`;
  const keep = () => {
    if (reader === undefined || !about) return;
    const rating = shown(answer(about));
    if (words.trim() && rating)
      drafts.set(slot(about), { about, words, rating });
    else drafts.delete(slot(about));
  };
  /** The popover comes to the answer on screen, and only there. */
  const ask = (key: string, wanted: boolean) => {
    if (key !== here || (!wanted && key !== about)) return;
    open = wanted;
    unseen = false;
    about = key;
    if (wanted) turn++;
    else words = "";
  };

  function write(key: string, change: Change, send: Send, asks: boolean) {
    const one = answer(key);
    const scope = `rate:${key}`;
    const op = { change };
    clearToasts(scope);
    one.waiting.push(op);
    if (asks) {
      ask(key, change.verdict !== null);
      keep();
    }
    const asked = turn;
    changed();
    const run = one.last.then(async () => {
      let taken = false;
      let refusal: string | undefined;
      let expired = false;
      let gone = false;
      try {
        taken = await send(change);
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) {
          expired = error.status === 401;
          gone = error.status === 404 && !!reviewOf(key);
          refusal = expired
            ? "Session expired"
            : gone
              ? CHANGED
              : error.message;
        }
      }
      const at = one.waiting.indexOf(op);
      const later = one.waiting.slice(at + 1).map((next) => next.change);
      one.waiting.splice(at, 1);
      const noted = change.comment !== undefined;
      if (taken) {
        one.held = after(one.held, change);
        if (noted) {
          if (key === about && turn === asked) open = false;
          // Also where the question has moved to the review's new words.
          if (holds(key) && words.trim() === change.comment) words = "";
          if (drafts.get(slot(key))?.words.trim() === change.comment)
            drafts.delete(slot(key));
          toast("Comment saved", "success", { scope });
        }
      } else if (!replaced(change, later)) {
        // A refused thumb leaves nothing to ask about. Refused words stay.
        if (asks && key === about && turn === asked) open = false;
        toast(
          refusal ?? `Couldn’t save ${noted ? "comment" : "rating"}`,
          "error",
          {
            scope,
            action: expired
              ? signIn(scope, () => {
                  // The press on the notice may have closed it over the words.
                  if (!noted || key !== about) return;
                  open = true;
                  keep();
                  changed();
                })
              : gone
                ? undefined
                : {
                    label: "Try again",
                    run: () => write(key, change, send, asks),
                  },
          },
        );
      }
      changed();
    });
    one.last = run;
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    version: () => version,
    /** Another answer stands here now: what was open belongs to the last one. */
    at(key: string) {
      if (key === here) return;
      here = key;
      unseen = false;
      if (!holds(key)) {
        open = false;
        words = "";
      }
      const draft = reader === undefined ? undefined : drafts.get(slot(key));
      if (draft && !words) {
        ({ about, words } = draft);
        if (about !== key) answer(about).held = draft.rating;
        unseen = true;
      }
      changed();
    },
    /** `from` is the read that `value` came with. A new one counts, also where
     * it says what an old one said. */
    read(key: string, value: Rating | undefined, from: unknown) {
      const one = answer(key);
      if (one.from !== from) {
        one.from = from;
        one.held = value;
      }
      const its = about === undefined ? undefined : answer(about);
      return {
        rating: shown(one),
        open: open && holds(key),
        unseen,
        turn,
        about,
        asked: its && shown(its),
        saving: !!its?.waiting.some(
          ({ change }) => change.comment !== undefined,
        ),
        words,
      };
    },
    /** The thumbs of the question found again have come on screen. */
    show() {
      if (!unseen) return;
      unseen = false;
      open = true;
      turn++;
      changed();
    },
    type(next: string) {
      words = next;
      keep();
      changed();
    },
    thumb(key: string, verdict: Verdict, send: Send) {
      const next = shown(answer(key))?.verdict === verdict ? null : verdict;
      write(
        key,
        { verdict: next, ...(next === "up" && { reason: null }) },
        send,
        true,
      );
    },
    reason(key: string, reason: Reason | null, send: Send) {
      write(key, { verdict: "down", reason }, send, false);
    },
    comment(key: string, said: string, send: Send) {
      const comment = said.trim().slice(0, COMMENT);
      const verdict = shown(answer(key))?.verdict;
      if (comment && verdict) write(key, { verdict, comment }, send, false);
    },
    /** `dismissed` by the reader, and not by a turned or filled screen. */
    close(dismissed = true) {
      if (!open) return;
      open = false;
      if (dismissed && about) drafts.delete(slot(about));
      changed();
    },
  };
}

const WHO = "Only Sharpen reads this.";

/** Where a browser does not size a field by its words, the script does. */
function grow(field: HTMLTextAreaElement) {
  if (CSS.supports("field-sizing", "content")) return;
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight}px`;
}
const grown = (field: HTMLTextAreaElement | null) => {
  if (field) grow(field);
};

/** What is asked, in the popover or in the bar. */
export function Question({
  reasons,
  rating,
  on,
  saving,
  bar,
  changed,
  words,
  onWords,
  onReason,
  onSave,
  onClose,
}: {
  reasons: readonly Reason[];
  rating: Rating;
  on: boolean;
  saving: boolean;
  /** The low bar of a phone: one line to write in, which names who reads it. */
  bar?: boolean;
  /** The review has other words now: what was written waits for a thumb. */
  changed?: boolean;
  words: string;
  onWords: (words: string) => void;
  onReason: (reason: Reason | null) => void;
  onSave: (words: string) => void;
  onClose: () => void;
}) {
  const who = useId();
  const down = rating.verdict === "down";
  const stale = changed && !saving;
  return (
    <>
      <div className="hone-rate__head">
        <h2>{headOf(rating)}</h2>
        <IconButton label="Close" variant="quiet" onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      </div>
      {down && !changed && (
        <Chips
          single
          label="What was off?"
          options={reasons.map((value) => ({ value, label: LABELS[value] }))}
          value={rating.reason ? [rating.reason] : []}
          onChange={([next]) => onReason(next ?? null)}
          blocked={on ? undefined : "No signal"}
        />
      )}
      <Form
        className="hone-rate__write"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(words);
        }}
      >
        <Field label={<span className="sr-only">Comment</span>}>
          <textarea
            ref={grown}
            rows={bar ? 1 : 2}
            maxLength={COMMENT}
            value={words}
            readOnly={saving || changed}
            placeholder={bar ? WHO : undefined}
            aria-describedby={who}
            onChange={(event) => {
              onWords(event.target.value);
              grow(event.target);
            }}
          />
        </Field>
        <div className="hone-rate__foot">
          <p
            id={who}
            aria-live="polite"
            className={bar && !stale ? "sr-only" : undefined}
          >
            {stale ? CHANGED : WHO}
          </p>
          <Button
            type="submit"
            variant="primary"
            working={saving}
            disabled={!on || changed || !words.trim()}
          >
            Save
          </Button>
        </div>
      </Form>
    </>
  );
}

const headOf = (rating: Rating) =>
  rating.verdict === "down" ? "What was off?" : "What helped?";

/** The film. Nothing lies on it. */
const PICTURES = "video, canvas";

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
export type Side = "top" | "bottom" | "left" | "right";

const shared = (one: Box, two: Box) =>
  Math.max(0, Math.min(one.right, two.right) - Math.max(one.left, two.left)) *
  Math.max(0, Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top));

/** The first side of the thumbs where the popover lies on no picture and stands
 * in the window. Where none does, the one that covers least, the picture first. */
export function awaySide(
  anchor: Box,
  pictures: Box[],
  size: { width: number; height: number },
  view: { width: number; height: number },
): Side {
  const { width, height } = size;
  // As the popover places itself: six pixels away, its end at the thumbs' end.
  const cost = (side: Side) => {
    const left =
      side === "left"
        ? anchor.left - 6 - width
        : side === "right"
          ? anchor.right + 6
          : anchor.right - width;
    const top =
      side === "top"
        ? anchor.top - 6 - height
        : side === "bottom"
          ? anchor.bottom + 6
          : anchor.bottom - height;
    const box = { left, top, right: left + width, bottom: top + height };
    const inside = shared(box, {
      left: 0,
      top: 0,
      right: view.width,
      bottom: view.height,
    });
    return [
      pictures.reduce((sum, picture) => sum + shared(box, picture), 0),
      width * height - inside,
    ] as const;
  };
  // Below the thumbs, so the words being judged stay in sight.
  let best: Side = "bottom";
  let least = cost(best);
  for (const side of ["top", "left", "right"] as const) {
    const next = cost(side);
    if ((next[0] - least[0] || next[1] - least[1]) < 0) {
      best = side;
      least = next;
    }
  }
  return best;
}

type Asking = {
  label: string;
  anchor: RefObject<HTMLElement | null>;
  /** Where the focus returns: the thumb that was pressed. */
  back: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Closed by scrolling it away, which keeps the words. */
  onLeave?: () => void;
  children: ReactNode;
};

/** Scrolls only as far as it takes for this much room to stand under `node`. */
function scrollClear(node: HTMLElement, room: number) {
  node.style.scrollMarginBlockEnd = `${room}px`;
  node.scrollIntoView({ block: "nearest", inline: "nearest" });
  node.style.scrollMarginBlockEnd = "";
}

/** Where the thumbs still lie under the bar, because the page or the sheet
 * ends right after them, it gets as much room at its end as they need. */
function makeRoom(pair: HTMLElement, bar: HTMLElement) {
  const room = bar.offsetHeight + 8;
  // Measured where it will stand, not where it is on its way up.
  const top = innerHeight - room;
  scrollClear(pair, room);
  if (pair.getBoundingClientRect().bottom <= top) return;
  let scroller = pair.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
    scroller = scroller.parentElement;
  const node = scroller ?? document.body;
  const before = node.style.paddingBlockEnd;
  node.style.paddingBlockEnd = `${room}px`;
  scrollClear(pair, room);
  return () => {
    node.style.paddingBlockEnd = before;
  };
}

/** It goes with the answer: scrolled away, it closes, unless one is writing. */
function useLeaving(
  anchor: RefObject<HTMLElement | null>,
  own: RefObject<HTMLElement | null>,
  close: () => void,
) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const node = anchor.current;
    if (!node) return;
    const watch = new IntersectionObserver((entries) => {
      if (
        !entries.at(-1)?.isIntersecting &&
        !own.current?.contains(document.activeElement)
      )
        latest.current();
    });
    watch.observe(node);
    return () => watch.disconnect();
  }, [anchor, own]);
}

/** The small popover at the thumb, on the side away from the film. The focus
 * comes to the popover itself, never into the text. */
function Above({ label, anchor, back, onClose, onLeave, children }: Asking) {
  const popup = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<Side>("bottom");
  useLeaving(anchor, popup, onLeave ?? onClose);
  const placed = useCallback(
    (node: HTMLDivElement | null) => {
      popup.current = node;
      if (!node || !anchor.current) return;
      const pictures = [...document.querySelectorAll(PICTURES)]
        .map((picture) => picture.getBoundingClientRect())
        .filter((box) => box.width && box.height);
      const size = { width: node.offsetWidth, height: node.offsetHeight };
      const next = awaySide(
        anchor.current.getBoundingClientRect(),
        pictures,
        size,
        {
          width: innerWidth,
          height: innerHeight,
        },
      );
      // Under a film with no room left below, the page makes the room: else
      // the popover would be turned over onto the picture.
      if (next === "bottom") scrollClear(anchor.current, size.height + 14);
      setSide(next);
    },
    [anchor],
  );
  return (
    <Popover
      label={label}
      anchor={anchor}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      side={side}
      align="end"
      className="hone-rate__pop"
      ref={placed}
      initialFocus={popup}
      finalFocus={back}
    >
      {children}
    </Popover>
  );
}

const moves = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The low bar of a phone, along the foot of the screen. It dims nothing and
 * holds nobody: the film plays on and can be used, and the focus stays where it
 * was. Tab goes from the thumbs into it and out again. */
function Bar({ label, anchor, back, onClose, onLeave, children }: Asking) {
  const bar = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLeaving(anchor, bar, onLeave ?? onClose);
  useLayoutEffect(() => {
    const node = bar.current;
    const pair = anchor.current;
    if (!node || !pair) return;
    // Only thumbs that would lie under it are scrolled up, just above it.
    const giveBack = makeRoom(pair, node);
    return () => {
      giveBack?.();
      if (node.contains(document.activeElement))
        back.current?.focus({ preventScroll: true });
      // It leaves the way it came: a copy that nobody can press goes down.
      if (!moves()) return;
      const home = node.parentElement;
      const copy = node.cloneNode(true) as HTMLElement;
      queueMicrotask(() => {
        // Another question takes its place at once.
        if (!home || home.querySelector(".hone-rate__bar")) return;
        copy.inert = true;
        copy.setAttribute("aria-hidden", "true");
        copy.classList.replace("hone-rate__bar", "hone-rate__left");
        home.appendChild(copy);
        copy
          .animate({ translate: "0 100%" }, { duration: 200, fill: "forwards" })
          .finished.finally(() => copy.remove());
      });
    };
  }, [anchor, back]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // The sheet it may stand in stays open.
        event.preventDefault();
        event.stopPropagation();
        return close.current();
      }
      if (event.key !== "Tab") return;
      const thumb = [...(anchor.current?.querySelectorAll("button") ?? [])].at(
        -1,
      );
      const inside = [
        ...(bar.current?.querySelectorAll<HTMLButtonElement>(
          "button, textarea",
        ) ?? []),
      ].filter((one) => !one.disabled && one.tabIndex >= 0);
      const at = document.activeElement;
      const into = !event.shiftKey && at === thumb;
      if (into || (event.shiftKey && at === inside[0])) {
        event.preventDefault();
        (into ? inside[0] : thumb)?.focus();
      }
      // The browser goes on from the thumb to what follows it.
      else if (!event.shiftKey && at === inside.at(-1)) thumb?.focus();
    };
    // Elsewhere on the same answer, another of its tabs, another pair of thumbs.
    // The film and its controls leave it standing. A click, not a press: a
    // finger that scrolls presses too.
    const press = (event: Event) => {
      const at = event.target as Element;
      if (bar.current?.contains(at) || anchor.current?.contains(at)) return;
      if (at.closest(PICTURES)) return;
      const answer =
        anchor.current?.closest("[data-rated]") ??
        anchor.current?.parentElement;
      if (answer?.contains(at) || at.closest('[role="tab"], .hone-rate__thumb'))
        close.current();
    };
    addEventListener("keydown", key, true);
    document.addEventListener("click", press, true);
    return () => {
      removeEventListener("keydown", key, true);
      document.removeEventListener("click", press, true);
    };
  }, [anchor]);
  const drawn = (
    // The night of the place it came from goes with it.
    <div
      className="hone-rate__sheet"
      data-night={anchor.current?.closest("[data-night]") ? "" : undefined}
    >
      <div
        className="hone-rate__bar"
        role="dialog"
        aria-label={label}
        ref={bar}
      >
        {children}
      </div>
    </div>
  );
  // In a sheet it belongs to the sheet: outside it, nothing can be pressed.
  return typeof document === "undefined"
    ? drawn
    : createPortal(
        drawn,
        anchor.current?.closest('[role="dialog"]') ?? document.body,
      );
}

export function Ask({ wide, ...asking }: Asking & { wide: boolean }) {
  return wide ? <Above {...asking} /> : <Bar {...asking} />;
}

/** From here on the popover stands at the thumb. In ems, so large text keeps the bar. */
const WIDE = "(min-width: 51.25em)";
/** A phone on its side: nothing lies over the film, the thumb saves alone. */
const TURNED = "(orientation: landscape) and (max-height: 31.25em)";

function followFullScreen(turned: () => void) {
  document.addEventListener("fullscreenchange", turned);
  return () => document.removeEventListener("fullscreenchange", turned);
}

const THUMBS = [
  { verdict: "up", label: "Helpful", Sign: ThumbsUp },
  { verdict: "down", label: "Not helpful", Sign: ThumbsDown },
] as const;

/** Thumbs up and down on one thing Hone+ says. `send` belongs to this
 * `subject`: a write, and its Try again, may run after another is shown. It
 * answers false or throws when the server did not take the change. */
export function Rate({
  kind,
  subject,
  value,
  read,
  send,
  reasons = REASONS[kind],
  reader,
}: {
  /** Who rates, so that typed words are found again only by them. */
  reader?: string;
  kind: Kind;
  subject: string;
  value: Rating | undefined;
  /** What `value` was read from: another one each time the page read again. */
  read: unknown;
  send: Send;
  /** Fewer than the kind has, where one of them would be refused. */
  reasons?: readonly Reason[];
}) {
  const [ratings] = useState(() => createRatings(reader));
  useSyncExternalStore(ratings.subscribe, ratings.version, ratings.version);
  const key = `${kind}:${subject}`;
  useLayoutEffect(() => ratings.at(key), [ratings, key]);
  const { rating, open, unseen, turn, about, asked, saving, words } =
    ratings.read(key, value, read);
  const { on } = useSignal();
  const wide = useMedia(WIDE);
  const turned = useMedia(TURNED);
  const full = useSyncExternalStore(
    followFullScreen,
    () => !!document.fullscreenElement,
    () => false,
  );
  const quiet = turned || full;
  useEffect(() => {
    if (quiet && open) ratings.close(false);
  }, [ratings, quiet, open]);
  const anchor = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const node = anchor.current;
    if (!unseen || !node) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) ratings.show();
      },
      { threshold: 1 },
    );
    watch.observe(node);
    return () => watch.disconnect();
  }, [ratings, unseen]);
  // The one tip of the thumb that was just chosen.
  const [tipped, setTipped] = useState<string>();
  return (
    <>
      <link rel="stylesheet" href={mark} precedence="hone-mark" />
      <FilmStyles href={css} />
      <div className="hone-rate" ref={anchor}>
        {THUMBS.map(({ verdict, label, Sign }) => {
          const chosen = rating?.verdict === verdict;
          return (
            <IconButton
              key={verdict}
              className="hone-rate__thumb"
              variant="quiet"
              label={label}
              aria-pressed={chosen}
              data-tip={(chosen && tipped === `${key} ${verdict}`) || undefined}
              disabled={!on}
              onAnimationEnd={() => setTipped(undefined)}
              onClick={(event) => {
                back.current = event.currentTarget;
                if (chosen) setTipped(undefined);
                else {
                  setTipped(`${key} ${verdict}`);
                  feel("tick", event.currentTarget);
                }
                ratings.thumb(key, verdict, send);
              }}
            >
              <Sign aria-hidden />
            </IconButton>
          );
        })}
      </div>
      {open && asked && !quiet && (
        <Ask
          key={`${about} ${turn} ${wide}`}
          wide={wide}
          label={headOf(asked)}
          anchor={anchor}
          back={back}
          onClose={() => ratings.close()}
          onLeave={() => ratings.close(false)}
        >
          <Question
            reasons={reasons}
            rating={asked}
            on={on}
            saving={saving}
            bar={!wide}
            changed={about !== key}
            words={words}
            onWords={ratings.type}
            onReason={(reason) => ratings.reason(key, reason, send)}
            onSave={(words) => ratings.comment(key, words, send)}
            onClose={() => ratings.close()}
          />
        </Ask>
      )}
    </>
  );
}

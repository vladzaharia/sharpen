import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "../../../../../packages/ui/src";
import type { Shape } from "../../../../../src/team/coaching/clip-drawing";
import type { XY } from "../../../../../src/team/coaching/record/form";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import {
  type ReplayView,
  viewStretch,
} from "../../../../../src/team/coaching/replay-format";
import { chaseOf } from "../chase";
import { replayClock } from "../clock";
import type { Camera } from "../lens";
import type { Chosen } from "../on-ice";
import {
  distances,
  type Held,
  heldIn,
  holdOn,
  type Pause,
  standers,
  ways,
} from "../pause";
import {
  keepTrails,
  lineOf,
  pathOf,
  readTrails,
  type Shown,
  shownBy,
  trailsOf,
  wordOf,
} from "../trails";
import { Above, type AboveProps } from "./above";
import { Beside, SmallRink } from "./beside";
import { kitsOf, useRecord } from "./load";
import { usePassing } from "./passing";
import { type Cuts, placeAt } from "./place";
import { filmPuck, onFilm, puckAt } from "./puck";
import { nextSeen } from "./seen";
import type { RinkControls, Space as SpaceView } from "./space";
import type { Moved } from "./view";

export type Picture = "film" | "above" | "space";
const names: Record<Picture, string> = {
  film: "Film",
  above: "From above",
  space: "3D",
};

/** Whether this device can draw in three dimensions. */
function drawable() {
  if (typeof document === "undefined") return true;
  const canvas = document.createElement("canvas");
  try {
    const gl = canvas.getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

/** Along the middle of the ice. */
const spots: XY[] = [
  [50, 42],
  [100, 42],
  [150, 42],
];

/** The title after a move. */
export const movedTitle = (number: number | null | undefined, far: number) =>
  number === null || number === undefined
    ? `Moved ${far} ft`
    : `${number} moved ${far} ft`;

/** Puts everybody back. Pressed by keyboard, the focus goes to the player who
 * was moved, or to the picture when he is not there: not to the page. */
export function putBack(
  event: { detail: number; currentTarget: { ownerDocument: Document } },
  id: number | undefined,
  back: () => void,
) {
  const page = event.currentTarget.ownerDocument;
  // The button goes with the move: all is drawn before the focus is handed on.
  flushSync(back);
  if (event.detail) return;
  const picture = page.querySelector(".hone-room__picture");
  (
    picture?.querySelector<HTMLElement>(
      `.hone-world__grab[data-id="${id}"], .hone-space__grab[data-id="${id}"]`,
    ) ?? picture?.querySelector<HTMLElement>(".hone-world, .hone-space")
  )?.focus({ preventScroll: true });
}

export function movedBy(
  record: GameRecord,
  now: number,
  one: Moved,
  cuts?: Cuts,
) {
  const spot = placeAt(record, one.id, now, cuts);
  if (spot)
    return Math.round(
      Math.hypot(one.at[0] - spot.at[0], one.at[1] - spot.at[1]),
    );
}

// Intent can warm only the two public pieces. The first body request
// belongs to an explicit 3D choice, never focus or a hovering pointer.
function prepare() {
  if (
    document.visibilityState !== "visible" ||
    ("connection" in navigator &&
      (navigator.connection as { saveData?: boolean })?.saveData)
  )
    return;
  import("./space").then((m) => m.load3d()).catch(() => {});
  import("../../../../ice/assets")
    .then((m) => m.loadAssets("pro", "base"))
    .catch(() => {});
}

export function Switch({
  shown,
  gap,
  three,
  loading,
  line,
  again,
  drawing,
  pick,
}: {
  shown: Picture;
  /** Nothing is known at this moment: only the film. */
  gap: boolean;
  /** This device has 3D. */
  three: boolean;
  loading: boolean;
  line?: string;
  /** Nothing opened: the way to ask again, shut while asking is refused. */
  again?: { waiting: boolean; press(): void };
  /** Something is drawn on the ice: not in 3D, and on the film only where it
   * says where the ice lies. */
  drawing?: { film: boolean };
  pick(next: Picture): void;
}) {
  const all: Picture[] = three ? ["film", "above", "space"] : ["film", "above"];
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: buttons, not a form */}
      <div role="group" aria-label="Picture">
        {all.map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={shown === one}
            aria-busy={(one === "space" && loading) || undefined}
            disabled={
              (gap && one !== "film") ||
              (drawing &&
                (one === "space" || (one === "film" && !drawing.film)))
            }
            onPointerEnter={one === "space" && !gap ? prepare : undefined}
            onFocus={one === "space" && !gap ? prepare : undefined}
            onClick={() => pick(one)}
          >
            <span>{names[one]}</span>
            {one === "space" && loading && <i aria-hidden />}
          </button>
        ))}
      </div>
      <div className="hone-room__pictures-said">
        <p aria-live="polite">{line}</p>
        {again && (
          <button type="button" disabled={again.waiting} onClick={again.press}>
            Try again
          </button>
        )}
      </div>
    </>
  );
}

/** The film page's other two pictures: what is shown, and what they share. */
export function usePictures({
  id,
  recorded,
  bare = false,
  now,
  playing,
  seek = 0,
  sample,
  unavailable,
  review = false,
  lesson = false,
  passingOpen = false,
  who,
  away,
  leave,
  toggle,
  film,
  span,
  asked: question,
  answers,
  drawing,
  overhead,
  marked,
}: {
  /** Empty: a film without the choice. */
  id: string;
  /** The film said that it has a record. */
  recorded?: boolean;
  /** One clip of a review: it gets the ice, and none of what stands on it. */
  bare?: boolean;
  now: number;
  playing: boolean;
  seek?: number;
  sample?(): number | undefined;
  unavailable?(): void;
  /** Keep the question open on the game side. The illustrated side has its own clock. */
  review?: boolean;
  lesson?: boolean;
  passingOpen?: boolean;
  /** Whom the page follows. Nobody: the line is mine. */
  who?: Chosen;
  /** Something that is read on the film is open. */
  away: boolean;
  /** Closes it: a picture is chosen from the film. */
  leave(): void;
  toggle(): void;
  /** Where the film's picture looks, if it looks anywhere. */
  film?(): Camera | null | undefined;
  /** The film's span, where its index names one. */
  span?: ReplayView;
  /** A shift the page asks about: the film alone, and only this path in it. */
  asked?: { shift: string; path: number };
  /** See `useRecord`. */
  answers?: number;
  /** Something is drawn on it: who can be pressed waits until that is over. */
  drawing?: { film: boolean };
  /** Told how the rink from above lies in its box. */
  overhead?: AboveProps["seen"];
  /** What is drawn on the ice, to be seen whole from above. */
  marked?: Shape[];
}) {
  const [wanted, want] = useState<Picture>("film");
  const [presented, show] = useState(false);
  const [slot, cameraSlot] = useState<HTMLSpanElement | null>(null);
  const [loading, load] = useState(false);
  const [rising, rise] = useState(false);
  const [previous, returnTo] = useState<"film" | "above">("film");
  const {
    layers,
    record,
    head,
    look: worn,
    figures,
    cuts,
    tracks,
    mine,
    ours,
    known,
    failed,
    refused,
    waiting,
    retry,
  } = useRecord(
    id,
    now,
    playing,
    (loading || rising || wanted === "space") && !away && !lesson && !question,
    unavailable,
    answers,
    span,
  );
  const kits = useMemo(() => head && kitsOf(head), [head]);
  const puck = useMemo(
    () => (record && head ? filmPuck(record, head, span) : undefined),
    [record, head, span],
  );
  // The two lines on the ice, and which of them this device wants.
  const [word, setWord] = useState(readTrails);
  const steady = !!layers?.puck?.steady;
  const at = useMemo(
    () => head && ((place: XY) => onFilm(head, place, span)),
    [head, span],
  );
  // A teammate's key ends with the shift, and the lines are read anew with the next.
  const theirs = who && !who.mine ? who.key : undefined;
  const path = question?.path;
  // Who that is, is the question: a number would answer it.
  const look = useMemo<typeof worn>(
    () =>
      path === undefined
        ? worn
        : (id, now) => ({
            ...worn(id, now),
            ...(id === path && { number: null }),
          }),
    [worn, path],
  );
  const chase = useMemo(
    () =>
      path !== undefined
        ? layers &&
          at &&
          chaseOf(`path-${path}`, pathOf(layers, path), at, viewStretch(span))
        : who &&
          layers &&
          at &&
          chaseOf(
            who.mine ? "me" : `${who.number ?? who.key}`,
            lineOf(layers, theirs),
            at,
            viewStretch(span),
          ),
    [who, layers, at, theirs, span, path],
  );
  const drawn = useMemo(() => {
    if (!layers || !at) return;
    if (path !== undefined)
      return {
        laid: trailsOf(layers, pathOf(layers, path)),
        shown: { me: true, puck: false },
        film: at,
      };
    return {
      laid: trailsOf(layers, lineOf(layers, theirs)),
      shown: shownBy(word, steady),
      film: at,
    };
  }, [layers, at, word, steady, theirs, path]);
  const turn = (one: keyof Shown) => {
    const now = shownBy(word, steady);
    const next = wordOf({ ...now, [one]: !now[one] });
    setWord(next);
    keepTrails(next);
  };
  const [had, keep] = useState<string>();
  const controls = useRef<RinkControls>(null);
  const [Space, hold] = useState<typeof SpaceView>();

  const [three, has] = useState(drawable);
  const asked = useRef(0);
  // What the view on screen has to say: an outline, or nothing to draw.
  const [said, say] = useState<string>();
  if (record && had !== id) keep(id);

  const offered = had === id && !!id;
  // The first read that fails lets the room go. It is not taken again for the next.
  const [gone, goes] = useState<string>();
  if (failed && !offered && id && gone !== id) goes(id);
  /** The record is still read: its keys stand in their places, and nothing moves when it is here. */
  const held = !!recorded && !!id && !offered && !failed && gone !== id;
  const gap = offered && known && !record?.present(now).ids.length;
  // Who is shown the film stays on it: nothing opens again unasked.
  // A question is the film alone. What stood there before it comes back after.
  const asking = !!question;
  const left = (gap && !asking) || away || !id;
  if (left && wanted !== "film") want("film");
  // If the import arrives after a gap or a change of view it cannot open a
  // new picture over the one now on screen.
  useEffect(() => {
    if (!left && !lesson && !asking) return;
    asked.current++;
    load(false);
  }, [left, lesson, asking]);
  const plain = gap || away || lesson || asking || !known || !record || !head;
  const shown = plain ? "film" : rising ? "space" : wanted;
  // A climb that is cut short has no more to show.
  if (rising && plain) rise(false);
  const follow = who?.mine
    ? mine
    : who
      ? layers?.pathAt(who.key, now)
      : undefined;
  // While the film stands still somebody can be pressed, and the last seconds
  // drawn. He stays the chosen one in every picture until it runs again.
  const [pressed, press] = useState<Held>();
  const [back, turnBack] = useState(false);
  const still = !playing && !plain && !review;
  const all = useMemo(
    () =>
      still && record && layers
        ? standers({ record, look, layers, now, ours, mine, cuts })
        : [],
    [still, record, layers, look, now, ours, mine, cuts],
  );
  const one = heldIn(all, pressed, head);
  // Gone from the ice, or from the record as it is read now.
  if (pressed && !one) press(undefined);
  const {
    last,
    found,
    chosen,
    choose,
    drop,
    move,
    moved,
    panel,
    draft,
    clear,
  } = usePassing({
    head,
    record,
    now,
    playing,
    review,
    active: shown !== "film",
    seek,
    look,
    figures,
    ours,
    mine,
    cuts,
    roster: who?.key,
    follow,
    pressed: one?.id,
    release: () => press(undefined),
  });
  // Not beside a pass or a player who was moved, as played or not.
  const stands = still && !passingOpen && !draft && shown !== "space";
  if (back && !stands) turnBack(false);
  const acts = useRef({ choose, drop });
  acts.current = { choose, drop };
  const pause = useMemo<Pause | undefined>(
    () =>
      stands && !drawing && head && record && layers && all.length
        ? {
            all,
            one,
            puck: puckAt(record, now, true)?.at,
            lines: one ? distances(all, one, head.rink.goals) : [],
            press(id) {
              const next = all.find((o) => o.id === id);
              if (!next || next === one) return acts.current.choose();
              acts.current.drop();
              press(holdOn(next, head));
            },
            away: () => acts.current.choose(),
            back: { on: back, turn: () => turnBack((was) => !was) },
            ways: (fine, trim) => ways(layers, all, now, fine, trim, cuts),
          }
        : undefined,
    [stands, drawing, head, layers, record, all, one, back, now, cuts],
  );
  useEffect(() => {
    if (shown !== "space") show(false);
  }, [shown]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A pending import belongs to this replay.
  useEffect(
    () => () => {
      asked.current++;
    },
    [id],
  );

  function pick(next: Picture) {
    const mine = ++asked.current;
    if (!review) leave();
    if (next === shown && !rising && !loading && !failed) return;
    load(false);
    if (next !== "film" && failed) retry();
    if (next === "film") {
      clear();
      rise(false);
      want("film");
      return;
    }
    if (next === "above") {
      // Rise to the overhead camera, then hand off to the diagram.
      if (shown === "space" && presented && Space) rise(true);
      want("above");
      return;
    }
    rise(false);
    // 3D starts where the film looks; from above there is no such place.
    const open = () => {
      returnTo(wanted === "above" ? "above" : "film");
      show(false);
      want("space");
    };
    if (Space) {
      open();
      return;
    }
    load(true);
    import("./space")
      .then(async (found) => {
        await found.load3d();
        if (mine !== asked.current) return;
        hold(() => found.Space);
        open();
        load(false);
      })
      .catch(() => {
        if (mine !== asked.current) return;
        load(false);
        toast("3D did not open");
      });
  }

  const until = gap && record ? nextSeen(record, now) : undefined;
  // Why there is only film, or what the picture on screen has to say.
  const none = gap || (failed && !known && wanted !== "film");
  const line =
    until !== undefined
      ? `Only film until ${replayClock(until)}`
      : none
        ? (!known && refused) || "No positions for this part"
        : shown === "film"
          ? undefined
          : said;

  const far = record && last ? movedBy(record, now, last, cuts) : undefined;
  const number = last ? look(last.id, now).number : null;
  const field =
    far === undefined
      ? undefined
      : {
          text: draft?.original ? "As played" : movedTitle(number, far),
          id: last?.id,
          back: () => panel?.back(),
          original: !!draft?.original,
          compare: panel?.compare,
        };

  const view = record &&
    head && {
      record,
      head,
      now,
      playing,
      chosen,
      choose,
      look,
      figures,
      moved,
      move,
      cuts,
      found,
      review,
      readOnly: review || !!draft?.original,
      comparing: !!draft,
      passingOpen,
    };
  const seen = view && {
    ...view,
    ours,
    mine,
    say,
    toggle,
    // The recorded trail points back through the passer in the same
    // colour as a lane. Set it aside while reading the passing options.
    trails: review || moved.length || passingOpen ? undefined : drawn,
  };
  let over = null;
  if (seen && shown === "above")
    over = (
      <Above
        {...seen}
        lens={film}
        slot={slot}
        pause={pause}
        seen={overhead}
        hold={marked}
      />
    );
  else if (seen && shown === "space" && Space)
    over = (
      <Space
        {...seen}
        film={previous === "film" ? film : undefined}
        tracks={tracks}
        controls={controls}
        slot={slot}
        sample={sample}
        passing={review ? undefined : {}}
        ready={() => show(true)}
        high={rising}
        settled={(high) => {
          if (high && rising) rise(false);
        }}
        failed={() => {
          has(drawable());
          toast("3D did not open");
          rise(false);
          want(previous);
        }}
      />
    );

  // Where the ice lies goes with the lines on it, also where none is drawn.
  const clean = useMemo(
    () => drawn && { ...drawn, shown: { me: false, puck: false } },
    [drawn],
  );
  // Refused before anything opened: the row says why all the same.
  const shut = !offered && !!id && !!refused;
  const waitingAbove = shown === "space" && !presented && previous === "above";

  const whole = {
    offered,
    /** Room for the record that is on its way. */
    held,
    /** What the record says of the game, minute by minute. */
    layers,
    /** Where a place of the ice lies on the film. */
    film: at,
    /** Where the one the page follows is. */
    chase,
    /** The rink from above can stand in place of the film. */
    rises: offered && !!record && !!head && known && !gap && !lesson && !asking,
    /** A place of the ice can be drawn on now. */
    draws: stands && !moved.length,
    /** The film says where the ice lies. */
    get filmed() {
      return !!at && spots.some((one) => at(one));
    },
    /** The size of the ice. */
    sheet: head?.rink,
    /** Which picture stands. */
    shown,
    pick,
    covered:
      shown === "above" || waitingAbove || (shown === "space" && presented),
    beneath: waitingAbove && seen && <Above {...seen} lens={film} />,
    pending: shown === "space" && !presented,
    rink: shown === "space" && presented ? controls : undefined,
    cameraSlot:
      shown === "above" || (shown === "space" && presented)
        ? cameraSlot
        : undefined,
    canPass: !!found && !review,
    passing: panel,
    three: wanted === "space" && three && !!id && !!record && known && !gap,
    kits,
    /** What a press and the last seconds show while the film stands still. */
    pause,
    /** The lines on the ice, the same until one of them changes. */
    lines: drawn,
    /** What the key and its panel turn on and off. */
    trails: drawn && { shown: drawn.shown, mine: drawn.laid.mine, turn },
    /** Where the puck lies on the film, at any time of the record held. */
    puck,
    over,
    /** The small picture, and the film in it where something covers the film. */
    beside: (
      hidden: boolean,
      paint: (canvas: HTMLCanvasElement | null) => void,
      shapes?: Shape[],
    ) => {
      if (!head)
        return held ? <div className="hone-world__beside" data-held /> : null;
      const under =
        hidden ||
        shown === "above" ||
        waitingAbove ||
        (shown === "space" && presented);
      return (
        <Beside
          head={head}
          view={(known && view) || undefined}
          trails={drawn}
          film={under ? paint : undefined}
          shapes={shapes}
          press={
            under
              ? () => pick("film")
              : offered && known && !gap
                ? () => pick("above")
                : undefined
          }
        />
      );
    },
    /** The rink from above, small, with something drawn on it. */
    small: (shapes: Shape[], empty = false) =>
      (head || empty) && (
        <SmallRink
          rink={head?.rink}
          view={(!empty && known && view) || undefined}
          shapes={shapes}
        />
      ),
    field,
    switch:
      offered || shut || held ? (
        <Switch
          shown={rising || waitingAbove ? "above" : shown}
          gap={gap || shut || held}
          three={three}
          loading={loading || (shown === "space" && !presented)}
          line={shut ? refused : line}
          again={shut ? { waiting, press: retry } : undefined}
          drawing={drawing}
          pick={pick}
        />
      ) : null,
  };
  if (!bare) return whole;
  return {
    ...whole,
    offered: false,
    held: false,
    layers: undefined,
    chase: undefined,
    rises: false,
    draws: false,
    canPass: false,
    passing: undefined,
    three: false,
    kits: undefined,
    pause: undefined,
    lines: clean,
    trails: undefined,
    puck: undefined,
    beside: () => null,
    field: undefined,
    switch: null,
  };
}

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "../../../../../packages/ui/src";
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
  keepTrails,
  lineOf,
  pathOf,
  readTrails,
  type Shown,
  shownBy,
  trailsOf,
  wordOf,
} from "../trails";
import { Above } from "./above";
import { Beside } from "./beside";
import { kitsOf, useRecord } from "./load";
import { moves } from "./move";
import { filmPuck, onFilm } from "./puck";
import { nextSeen } from "./seen";
import type { Space as SpaceView } from "./space";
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
  const gl = canvas.getContext("webgl2");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return !!gl;
}

/** Feet a moved player stands from where the record has him. */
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

export function movedBy(record: GameRecord, now: number, one: Moved) {
  const spot = record.show(one.id, now);
  if (spot)
    return Math.round(Math.hypot(one.at[0] - spot.x, one.at[1] - spot.y));
}

export function Switch({
  shown,
  gap,
  three,
  loading,
  line,
  again,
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
            disabled={gap && one !== "film"}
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
  now,
  playing,
  wearing,
  who,
  away,
  leave,
  toggle,
  film,
  span,
  asked: question,
  answers,
}: {
  /** Empty: a film without the choice. */
  id: string;
  /** The film said that it has a record. */
  recorded?: boolean;
  now: number;
  playing: boolean;
  /** The number the film follows. */
  wearing?: number;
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
}) {
  const [start, from] = useState<Camera>();
  const {
    layers,
    record,
    head,
    look: worn,
    figures,
    known,
    failed,
    refused,
    waiting,
    retry,
  } = useRecord(id, now, playing, answers, span);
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
  const [wanted, want] = useState<Picture>("film");
  const [had, keep] = useState<string>();
  const [chosen, choose] = useState<number>();
  const [put, place] = useState<{ at: number; list: Moved[] }>();
  const [Space, hold] = useState<typeof SpaceView>();
  const [loading, load] = useState(false);
  const [rising, rise] = useState(false);
  const [three, has] = useState(drawable);
  const asked = useRef(0);
  // What the view on screen has to say: an outline, or nothing to draw.
  const [said, say] = useState<string>();
  if (record && had !== id) keep(id);
  if (away && wanted !== "film") want("film");

  const offered = had === id && !!id;
  // The first read that fails lets the room go. It is not taken again for the next.
  const [gone, goes] = useState<string>();
  if (failed && !offered && id && gone !== id) goes(id);
  /** The record is still read: its keys stand in their places, and nothing moves when it is here. */
  const held = !!recorded && !!id && !offered && !failed && gone !== id;
  const gap = offered && known && !record?.present(now).ids.length;
  // Who is shown the film stays on it: nothing opens again unasked.
  if (gap && !question && wanted !== "film") want("film");
  const plain = gap || away || !!question || !known || !record || !head;
  const shown = plain ? "film" : rising ? "space" : wanted;
  // A climb that is cut short has no more to show.
  if (rising && plain) rise(false);
  const still =
    !!put && !playing && shown !== "film" && Math.abs(put.at - now) < 0.05;
  const moved = useMemo(() => (still && put ? put.list : []), [still, put]);
  useEffect(() => {
    if (put && !still) place(undefined);
  }, [put, still]);

  function pick(next: Picture) {
    const mine = ++asked.current;
    leave();
    load(false);
    if (next !== "film" && failed) retry();
    if (next !== "film" && record && wearing !== undefined) {
      const same = record
        .present(now)
        .ids.filter((one) => look(one, now).number === wearing);
      if (same.length === 1) choose(same[0]);
    }
    if (next === "film") {
      place(undefined);
      rise(false);
      want("film");
      return;
    }
    if (next === "above") {
      // Out of 3D the camera climbs first, and the sweaters lie down.
      if (shown === "space" && Space) rise(true);
      want("above");
      return;
    }
    rise(false);
    // 3D starts where the film looks; from above there is no such place.
    const open = () => {
      from((wanted === "film" && film?.()) || undefined);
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

  const last = moved.at(-1);
  const far = record && last ? movedBy(record, now, last) : undefined;
  const number = last ? look(last.id, now).number : null;
  const field =
    far === undefined
      ? undefined
      : {
          text: movedTitle(number, far),
          id: last?.id,
          back: () => place(undefined),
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
      move: (one?: Moved) => {
        if (!playing) place({ at: now, list: moves(moved, one) });
      },
    };
  // A reader with figures of their own reads them as their side's.
  const own = figures === "all" ? undefined : figures[0];
  const seen = view && {
    ...view,
    ours: own === undefined ? undefined : look(own, now).side,
    mine: own,
    say,
    toggle,
  };
  let over = null;
  if (seen && shown === "above")
    over = <Above {...seen} lens={film} trails={away ? undefined : drawn} />;
  else if (seen && shown === "space" && Space)
    over = (
      <Space
        {...seen}
        film={start}
        high={rising}
        settled={(high) => {
          if (high && rising) rise(false);
        }}
        failed={() => {
          has(false);
          rise(false);
          want("film");
        }}
      />
    );

  // Refused before anything opened: the row says why all the same.
  const shut = !offered && !!id && !!refused;

  return {
    offered,
    /** Room for the record that is on its way. */
    held,
    /** What the record says of the game, minute by minute. */
    layers,
    /** Where a place of the ice lies on the film. */
    film: at,
    /** Where the one the page follows is. */
    chase,
    covered: shown !== "film",
    kits,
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
    ) => {
      if (!head)
        return held ? <div className="hone-world__beside" data-held /> : null;
      const under = hidden || shown !== "film";
      return (
        <Beside
          head={head}
          view={(known && view) || undefined}
          trails={drawn}
          film={under ? paint : undefined}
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
    field,
    switch:
      offered || shut || held ? (
        <Switch
          shown={rising ? "above" : shown}
          gap={gap || shut || held}
          three={three}
          loading={loading}
          line={shut ? refused : line}
          again={shut ? { waiting, press: retry } : undefined}
          pick={pick}
        />
      ) : null,
  };
}

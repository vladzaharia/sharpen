import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "../../../../../packages/ui/src";
import type { GameRecord } from "../../../../../src/team/coaching/record/judge";
import { replayClock } from "../clock";
import { Above } from "./above";
import { useRecord } from "./load";
import { around, moves } from "./move";
import type { Space as SpaceView } from "./space";
import type { Moved } from "./view";

export type Picture = "film" | "above" | "space";
const names: Record<Picture, string> = {
  film: "Film",
  above: "From above",
  space: "3D",
};

/** The next moment, in half seconds, at which anybody is on the record. */
export function filmUntil(record: GameRecord, now: number) {
  for (let t = 1; t <= 240; t++)
    if (record.present(now + t / 2).ids.length) return now + t / 2;
}

/** Whether this device can draw in three dimensions. */
function drawable() {
  if (typeof document === "undefined") return true;
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return !!gl;
}

/** Feet a moved player stands from where the record has him. */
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
  pick,
}: {
  shown: Picture;
  /** Nothing is known at this moment: only the film. */
  gap: boolean;
  /** This device has 3D. */
  three: boolean;
  loading: boolean;
  line?: string;
  pick(next: Picture): void;
}) {
  const all: Picture[] = three ? ["film", "above", "space"] : ["film", "above"];
  return (
    <div className="hone-room__pictures">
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
      <p aria-live="polite">{line}</p>
    </div>
  );
}

/** The film page's other two pictures: what is shown, and what they share. */
export function usePictures({
  id,
  now,
  playing,
  wearing,
  away,
  toggle,
}: {
  /** Empty: a film without the choice. */
  id: string;
  now: number;
  playing: boolean;
  /** The number the film follows. */
  wearing?: number;
  /** Something that is read on the film is open. */
  away: boolean;
  toggle(): void;
}) {
  const { record, head, look, figures } = useRecord(id, now);
  const [wanted, want] = useState<Picture>("film");
  const [had, keep] = useState<string>();
  const [chosen, choose] = useState<number>();
  const [put, place] = useState<{ at: number; list: Moved[] }>();
  const [Space, hold] = useState<typeof SpaceView>();
  const [loading, load] = useState(false);
  const [rising, rise] = useState(false);
  const [three, has] = useState(drawable);
  const asked = useRef(0);
  if (record && had !== id) keep(id);
  if (away && wanted !== "film") want("film");

  const offered = had === id && !!id;
  const gap = offered && !record?.present(now).ids.length;
  const shown = gap || away || !record || !head ? "film" : wanted;
  const still =
    !!put && !playing && shown !== "film" && Math.abs(put.at - now) < 0.05;
  const moved = useMemo(() => (still && put ? put.list : []), [still, put]);
  useEffect(() => {
    if (put && !still) place(undefined);
  }, [put, still]);

  function pick(next: Picture) {
    const mine = ++asked.current;
    load(false);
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
      if (wanted === "space" && Space) rise(true);
      else want("above");
      return;
    }
    rise(false);
    if (Space) {
      want("space");
      return;
    }
    load(true);
    import("./space")
      .then(async (found) => {
        await found.load3d();
        if (mine !== asked.current) return;
        hold(() => found.Space);
        want("space");
        load(false);
      })
      .catch(() => {
        if (mine !== asked.current) return;
        load(false);
        toast("3D did not open");
      });
  }

  const hollow =
    shown !== "film" &&
    !!record?.present(now).ids.some((one) => {
      return record.show(one, now)?.as === "hollow";
    });
  const until = gap && record ? filmUntil(record, now) : undefined;
  const line =
    until !== undefined
      ? `Only film until ${replayClock(until)}`
      : hollow
        ? "Hollow: not seen"
        : undefined;

  const last = moved.at(-1);
  const far = record && last ? movedBy(record, now, last) : undefined;
  const number = last ? look(last.id, now).number : null;
  const field =
    far === undefined
      ? undefined
      : {
          text: number === null ? `by ${far} ft` : `${number}, by ${far} ft`,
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
  let over = null;
  if (view && shown === "above")
    over = (
      <Above
        {...view}
        ours={own === undefined ? undefined : look(own, now).side}
        mine={own}
        toggle={toggle}
      />
    );
  else if (view && shown === "space" && Space) {
    const unseen = view.record
      .present(now)
      .ids.filter((one) => !view.record.show(one, now)).length;
    const near =
      last &&
      around(
        view.record,
        now,
        last.id,
        last.at,
        moved,
        look,
        view.head.rink.goals,
      );
    over = (
      <>
        <Space
          {...view}
          high={rising}
          around={
            near && {
              net: near.net,
              near: near.near,
              lanes: near.lanes.flatMap(({ to, feet, open }) =>
                feet === null || open === null ? [] : [{ to, feet, open }],
              ),
            }
          }
          settled={(high) => {
            if (!high || !rising) return;
            rise(false);
            want("above");
          }}
          failed={() => {
            has(false);
            rise(false);
            want("film");
          }}
        />
        {!!unseen && <div className="hone-world__hidden">{unseen} hidden</div>}
      </>
    );
  }

  return {
    offered,
    covered: shown !== "film",
    over,
    field,
    switch: offered ? (
      <Switch
        shown={rising ? "above" : shown}
        gap={gap}
        three={three}
        loading={loading}
        line={line}
        pick={pick}
      />
    ) : null,
  };
}

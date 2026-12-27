import { filmClock } from "../../../../src/team/film-facts";
import {
  allShifts,
  endToEnd,
  iceTime,
  type Reel,
  shiftAt,
  shiftWord,
} from "./reel";
import type { Window } from "./timeline";

/** The press that plays them, and the way back. */
export function ShiftsKey({
  name,
  on,
  press,
}: {
  /** Whose: mine, or the followed teammate's. */
  name: string;
  on: boolean;
  press(): void;
}) {
  return (
    <button
      type="button"
      className="hone-my-shifts__key"
      aria-pressed={on}
      onClick={press}
    >
      {name}
    </button>
  );
}

const played = (shifts: readonly Window[]) =>
  `${filmClock(Math.round(iceTime(shifts)))} on the ice`;

/** Which shift it is, over the picture; after the last one, what can be done next. */
export function ShiftsOver({
  reel,
  replay,
  leave,
}: {
  reel: Reel;
  replay(): void;
  leave(): void;
}) {
  if (!reel.over)
    return (
      <p className="hone-my-shifts__plate" aria-hidden>
        <span>{shiftWord(reel)}</span>
      </p>
    );
  return (
    <div className="hone-my-shifts__end">
      <p aria-hidden>
        <b>{allShifts(reel.shifts.length)}</b>
        {played(reel.shifts)}
      </p>
      <div>
        <button type="button" data-first onClick={replay}>
          Play again
        </button>
        <button type="button" onClick={leave}>
          Back to the game
        </button>
      </div>
    </div>
  );
}

/** What is said aloud: the shift, and then all of them. */
export const reelSaid = (reel?: Reel) =>
  !reel
    ? ""
    : reel.over
      ? `${allShifts(reel.shifts.length)}, ${played(reel.shifts)}`
      : shiftWord(reel);

/** The shifts on the game line: where they were played, or one after the other. */
export function ShiftBlocks({
  shifts,
  total,
  reel,
}: {
  shifts: readonly Window[];
  total: number;
  reel?: Reel;
}) {
  const row = reel && endToEnd(shifts);
  const blocks = shifts.map(({ start, end }, i) => {
    const { start: from, width } = row?.[i] ?? {
      start: start / total,
      // However short it was, it is seen.
      width: Math.max(0.008, (end - start) / total),
    };
    return (
      <i
        key={start}
        className="hone-my-shifts__block"
        data-as={
          !reel
            ? undefined
            : reel.over || i < reel.at
              ? "past"
              : i === reel.at
                ? "now"
                : "next"
        }
        style={{ "--p": from, "--w": width } as React.CSSProperties}
      />
    );
  });
  return (
    <>
      {blocks}
      {row?.slice(1).map(({ start }) => (
        <i
          key={start}
          className="hone-my-shifts__cut"
          style={{ "--p": start } as React.CSSProperties}
        />
      ))}
    </>
  );
}

const clamp = (part: number) => Math.max(0, Math.min(1, part));

/** Where the film stands on a line of nothing but shifts. */
export function reelHead({ shifts, at, over }: Reel, now: number) {
  const block = endToEnd(shifts)[at];
  const shift = shifts[at];
  if (!block || !shift) return 0;
  const done = (now - shift.start) / (shift.end - shift.start);
  return block.start + block.width * (over ? 1 : clamp(done));
}

/** The line as a slider whose steps are the shifts. */
export function reelSlider(
  reel: Reel,
  hop: (to: number) => void,
  name = "Shifts",
) {
  const last = reel.shifts.length - 1;
  return {
    role: "slider",
    tabIndex: 0,
    "aria-label": name,
    "aria-valuemin": 1,
    "aria-valuemax": last + 1,
    "aria-valuenow": reel.at + 1,
    "aria-valuetext": shiftWord(reel),
    onKeyDown(event: React.KeyboardEvent) {
      const to = {
        ArrowLeft: reel.at - 1,
        ArrowDown: reel.at - 1,
        ArrowRight: reel.at + 1,
        ArrowUp: reel.at + 1,
        Home: 0,
        End: last,
      }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      if (to >= 0 && to <= last && to !== reel.at) hop(to);
    },
  } as const;
}

export const reelSeek = (reel: Reel, hop: (to: number) => void) => {
  return (part: number) => {
    const to = shiftAt(reel.shifts, part);
    if (to !== reel.at || reel.over) hop(to);
  };
};

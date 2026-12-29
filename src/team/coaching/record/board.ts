// The goals on which the score sheet and the film's scoreboard agree. Two sources that know nothing of each other: a goal
// both have needs no other proof. The board knows home and guest, not the teams; the game's own goals say which is which.
import type { Anchor } from "./anchors";
import { type Head, RATE, type Scoreboard, type Shown } from "./form";
import { FAST, type Film, LOOKS, PERIOD } from "./moments";

/** One entry for each picture, in seconds of the film and of the clock. Null: not known. */
type Pictures = {
  times: number[];
  clock: (number | null)[];
  period: (number | null)[];
};
/** `period` null: the board's was never read. */
type Mark = { at: number; period: number | null; left: number };
type Timed = Mark & { period: number };
/** A number that went up. */
export type BoardGoal = {
  side: "home" | "guest";
  count: number;
  /** A film can hold the board of another game too. */
  game: number;
  /** The board around the window. Null: not known. */
  marks: [Mark, Mark] | null;
  /** The last second with the old number, and the first with the new one. */
  after: number;
  by: number;
  /** The clock stood there, or shortly before: since when. */
  stood: { left: number; at: number } | null;
  /** When the puck left the net, each time, and when play came to rest. */
  puck: number[];
  rest: number | null;
  /** A number fell around it, so that it may only be that number put right: entered wrong, or read low for long. */
  fell?: boolean;
  /** It came while a number stood that did not stay: the score here may be wrong. */
  unsure?: boolean;
};
/** A goal both have. `at` in seconds of the film. The score only where every goal of the sheet has a clock and a side. */
export type AgreedGoal = {
  side: "ours" | "theirs";
  at: number;
  score?: string;
};
export type Agreed = {
  goals: AgreedGoal[];
  /** Agreed goals whose clock on the sheet was over before the board's last old number. */
  late: number;
  /** What the board counted in that game. */
  board: number;
};
/** One goal of the league's sheet, overtime as period 4. `left` null: its time cannot be used. */
export type SheetGoal = Pick<Anchor, "side"> & {
  period: number;
  left: number | null;
};

/** Seconds of game clock to spare at both ends of a window. */
const SPARE = 2;
/** The number follows the goal by up to this long. Chosen on 19 goals of two games; `late` in the log says if it holds. */
const LAG = 30;
/** The puck is not at the net any more in the last seconds before the number. */
const EARLY = 6;
/** Feet from the net. */
const NET = 8;
/** Seconds to the next picture that shows the clock or the period. */
const NEXT = 60;
/** Seconds a clock shows the same when it stands. */
const STANDS = 4;
/** The clock also counts the break between two periods, from no more than this. */
const BREAK = 5 * 60;
/** Two goals are this far apart at least, or half of what the sheet has between them where that is less. */
const APART = 8;

const spread = (runs: Shown[]) =>
  runs.flatMap(([pictures, value]) =>
    Array<number | null>(pictures).fill(
      typeof value === "number" ? value : null,
    ),
  );

/** The nearest known value from a picture on, back or forth. */
function known(
  { times }: Pictures,
  values: (number | null)[],
  from: number,
  step: 1 | -1,
) {
  for (let i = from; i >= 0 && i < times.length; i += step) {
    if (Math.abs((times[i] as number) - (times[from] as number)) > NEXT) return;
    const value = values[i];
    if (value != null) return { i, value };
  }
}

/**
 * Where the clock counts the break, or may: the period had time to run out since the last reading, and the clock went up,
 * or was dark for longer than was left. Until a new period. One that goes up sooner was put back by hand.
 */
function breaks({ times, clock, period }: Pictures) {
  const out = clock.map(() => false);
  let [on, number, last] = [false, 0, -1];
  for (const [i, left] of clock.entries()) {
    number = period[i] ?? number;
    if (left === null) {
      out[i] = on;
      continue;
    }
    if (left > BREAK || number > 3) on = false;
    else if (last >= 0) {
      const before = clock[last] as number;
      const gone = (times[i] as number) - (times[last] as number);
      if (
        left > before ? gone >= before - SPARE : i - last > 1 && gone > before
      ) {
        on = true;
        // The dark before it may be the break too.
        out.fill(true, last + 1, i);
      }
    }
    out[i] = on;
    last = i;
  }
  return out;
}

/** Since when the clock has stood that stands at this picture. */
function stoodAt({ times, clock }: Pictures, i: number): BoardGoal["stood"] {
  const left = clock[i];
  if (!left || left >= PERIOD) return null;
  const time = (n: number) => times[n] as number;
  let [first, last] = [i, i];
  let before: number | undefined;
  for (let n = i - 1; n >= 0; n--) {
    if (clock[n] == null) continue;
    if (clock[n] !== left) {
      before = n;
      break;
    }
    first = n;
  }
  for (let n = i + 1; n < clock.length; n++) {
    if (clock[n] == null) continue;
    if (clock[n] !== left) break;
    last = n;
  }
  if (time(last) - time(first) < STANDS) return null;
  const ran = before === undefined ? 0 : (clock[before] as number) - left;
  return {
    left,
    at:
      before !== undefined && ran > 0
        ? Math.min(time(first), time(before) + ran)
        : time(first),
  };
}

/** The clock's stop at a change, or the last one that ended shortly before it. */
function stopAt(pictures: Pictures, i: number) {
  const { times } = pictures;
  const by = times[i] as number;
  for (let n = i; n >= 0 && by - (times[n] as number) <= LAG; n--) {
    const stood = stoodAt(pictures, n);
    if (stood) return stood;
  }
  return null;
}

/** The last moment of each stay of the puck at a net, in seconds. */
function stays(
  puck: Film["puck"],
  [gx, gy]: Head["rink"]["goals"][number],
  from: number,
  to: number,
) {
  const out: number[] = [];
  for (let t = Math.max(0, Math.ceil(from * RATE)); t <= to * RATE; t++) {
    const far = Math.hypot(
      (puck.x[t] as number) - gx,
      (puck.y[t] as number) - gy,
    );
    if (!(far < NET)) continue;
    if (t / RATE - (out.at(-1) ?? Number.NEGATIVE_INFINITY) <= 1) out.pop();
    out.push(t / RATE);
  }
  return out;
}

/** Where a side's number fell: since when it had shown the higher one, and when it was lower. */
type Fall = { side: BoardGoal["side"]; since: number; at: number };

function falls(part: Scoreboard, times: number[]) {
  return (["home", "guest"] as const).flatMap((side) => {
    const out: Fall[] = [];
    let [high, since] = [-1, 0];
    for (const [i, value] of spread(part[side]).entries()) {
      if (value === null || value === high) continue;
      if (value < high) out.push({ side, since, at: times[i] as number });
      [high, since] = [value, times[i] as number];
    }
    return out;
  });
}

/** The marks of the goals, in their order, that a fallen number throws into doubt. */
const doubted = (goals: BoardGoal[], down: Fall[]) =>
  goals.map((goal, i): BoardGoal => {
    const before = goals[i - 1]?.by ?? 0;
    const own = goals.slice(0, i).findLast((g) => g.side === goal.side);
    // Either side's since the change before, or its own since its last: that one is back where it was.
    const fell = down.some(
      ({ side, at }) =>
        at <= goal.by + LAG &&
        at > (side === goal.side ? (own?.by ?? 0) : before),
    );
    // It is set right by that side's next number, or else by the next of the other.
    const unsure = down.some(({ side, since, at }) => {
      const right =
        goals.find((g) => g.side === side && g.by >= at) ??
        goals.find((g) => g.by >= at);
      return goal.by >= since && goal.by < (right?.by ?? at);
    });
    return { ...goal, ...(fell && { fell }), ...(unsure && { unsure }) };
  });

/** The board's goals with what the film shows around each. `play`: the usual skater's pace at every look. */
export function boardGoals(
  part: Scoreboard,
  { puck, rink }: Pick<Film, "puck" | "rink">,
  play: Float64Array,
): BoardGoal[] {
  let moment = 0;
  const pictures: Pictures = {
    times: part.at.map((step) => {
      moment += step;
      return moment / RATE;
    }),
    clock: spread(part.clock),
    period: spread(part.period),
  };
  const pause = breaks(pictures);
  pictures.clock = pictures.clock.map((left, i) => (pause[i] ? null : left));
  const { times, clock, period } = pictures;
  // A period that falls is another game's.
  let [game, last] = [0, 0];
  const games = period.map((p) => {
    if (p !== null && p < last) game++;
    last = p ?? last;
    return game;
  });
  const mark = (i: number, step: 1 | -1, change: number | null) => {
    const left = known(pictures, clock, i, step);
    if (!left) return;
    const shown =
      known(pictures, period, left.i, step) ??
      known(pictures, period, left.i, step === 1 ? -1 : 1);
    const number = shown?.value ?? change;
    return { at: times[left.i] as number, period: number, left: left.value };
  };
  const seen = part.changes.map((change) => {
    const [after, by] = [change.after / RATE, change.by / RATE];
    const [a, b] = [times.indexOf(after), times.indexOf(by)];
    const first = mark(a, -1, change.period);
    const second = mark(b, 1, change.period);
    const start = Math.min(after, by - LAG);
    const stop = by - EARLY;
    let rest: number | null = null;
    for (
      let k = Math.min(play.length - 1, Math.floor(stop * LOOKS));
      rest === null && k >= Math.max(0, start * LOOKS);
      k--
    )
      if ((play[k] as number) >= FAST) rest = k / LOOKS;
    const goal: BoardGoal = {
      ...{ side: change.side, count: change.to - change.from },
      ...{ game: games[b] ?? 0, after, by, rest, puck: [] },
      // A number put up in the break does not say when the goal was.
      marks: first && second && !pause[b] ? [first, second] : null,
      stood: stopAt(pictures, b),
    };
    return {
      goal,
      nets: rink.goals.map((net) => stays(puck, net, start, stop)),
    };
  });
  // A side shoots at one net in periods 1 and 3 and at the other in 2: the net where the puck was last, most often.
  const turned = ({ side, marks }: BoardGoal) => {
    const period = marks?.[0].period === null ? null : marks?.[1].period;
    return period != null && period <= 3
      ? (side === "home") === (period !== 2)
      : undefined;
  };
  let votes = 0;
  for (const { goal, nets } of seen) {
    const turn = turned(goal);
    const [l, r] = nets.map((net) => net.at(-1) ?? 0) as [number, number];
    if (turn !== undefined && l !== r) votes += r > l === turn ? 1 : -1;
  }
  const goals = seen.map(({ goal, nets }) => {
    const turn = turned(goal);
    return {
      ...goal,
      puck:
        turn === undefined || !votes
          ? nets.flat().sort((a, b) => a - b)
          : (nets[turn === votes > 0 ? 1 : 0] as number[]),
    };
  });
  return doubted(goals, falls(part, times));
}

/** Game time, from the first faceoff on. Overtime follows the third period, however long it is. */
const played = ({ period, left }: { period: number; left: number }) =>
  period * PERIOD - left;

type Goal = SheetGoal & { left: number; i: number };
type Slot = { goal: BoardGoal };

const timed = (marks: BoardGoal["marks"]): marks is [Timed, Timed] =>
  marks?.every(({ period }) => period !== null) === true;

const fits = (goal: Goal, { goal: { marks } }: Slot) =>
  timed(marks) &&
  goal.period >= marks[0].period &&
  goal.period <= marks[1].period &&
  played(goal) >= Math.min(played(marks[0]), played(marks[1]) - LAG) - SPARE &&
  played(goal) <= played(marks[1]) + SPARE;

/** Goals and changes of one side in their order, each used once. */
function pair(goals: Goal[], slots: Slot[]) {
  const pairs = new Map<Goal, Slot>();
  let at = 0;
  for (const goal of goals) {
    let k = at;
    while (k < slots.length && !fits(goal, slots[k] as Slot)) k++;
    if (k === slots.length) continue;
    pairs.set(goal, slots[k] as Slot);
    at = k + 1;
  }
  return pairs;
}

const count = (goals: BoardGoal[]) => goals.reduce((n, g) => n + g.count, 0);

/** When a goal was, by its change. `from`: it was later than this. */
function moment({ left, period }: Goal, { goal }: Slot, from: number) {
  const { stood, rest, after, by } = goal;
  const [first, last] = goal.marks as [Timed, Timed];
  if (stood && period === last.period && Math.abs(stood.left - left) <= SPARE)
    return stood.at;
  const puck = goal.puck.filter((t) => t > from);
  if (goal.count === 1 && by - after <= LAG)
    return puck.at(-1) ?? rest ?? first.at;
  // In a long window, or of two goals in one, the sheet's clock says when.
  const about = Math.min(
    by,
    Math.max(
      first.at,
      period === first.period
        ? first.at + first.left - left
        : last.at - left + last.left,
    ),
  );
  return puck.findLast((t) => t <= about + SPARE && t >= about - LAG) ?? about;
}

/**
 * The sheet's goals that the board shows too, in their order: same side, same period, the sheet's clock inside the
 * board's window. Which side of the board is ours, and which game of the film it is, says the one way in which most
 * goals fit. Where two ways fit as many, there is none. Nor where chance would do it: over half of what sheet or board
 * has must fit, whichever has less, and two at least, but for the one goal of a game. `clock` null: the sheet does not
 * say whether its times are time left or time played, and the board decides that too.
 */
export function agree(
  board: BoardGoal[],
  sheet: SheetGoal[],
  clock: "left" | null,
  /** Whether these are all the goals of the game. */
  all = true,
): Agreed {
  let best = 0;
  let found: Agreed | undefined;
  const ordered = (goals: Goal[]) =>
    goals.sort((a, b) => played(a) - played(b) || a.i - b.i);
  for (const counts of clock ? [clock] : (["left", "played"] as const)) {
    const usable = ordered(
      sheet.flatMap((g, i) => {
        if (g.left === null || g.left > PERIOD) return [];
        if (counts === "left") return { ...g, left: g.left, i };
        return g.period > 3 ? [] : { ...g, left: PERIOD - g.left, i };
      }),
    );
    for (const game of new Set(board.map((b) => b.game)))
      for (const ours of ["home", "guest"] as const) {
        const sure: [Goal, Slot][] = [];
        const own = board.filter((b) => b.game === game);
        let size = 0;
        for (const side of ["home", "guest"] as const) {
          const goals = usable.filter(
            (g) => g.side === (side === ours ? "ours" : "theirs"),
          );
          const slots = own
            .filter((b) => b.side === side)
            .flatMap((goal) =>
              Array.from({ length: goal.count }, () => ({ goal })),
            );
          const pairs = pair(goals, slots);
          size += pairs.size;
          for (const [goal, slot] of pairs) {
            // Another goal, or another change, would do as well: nobody knows which.
            const others = goals.filter((g) => g !== goal);
            const rest = slots.filter((s) => s.goal !== slot.goal);
            if (
              pair(others, slots).size < pairs.size &&
              pair(goals, rest).size < pairs.size
            )
              sure.push([goal, slot]);
          }
        }
        if (size < best || !size) continue;
        // As many as another way: none, until one fits better.
        found = undefined;
        const total = count(own);
        const enough =
          size * 2 > Math.min(sheet.length, total) &&
          size >= Math.min(2, Math.max(sheet.length, total));
        if (size > best && enough) {
          const at = new Map<number, number>();
          let late = 0;
          let last: { goal: Goal; at: number } | undefined;
          for (const [goal, slot] of sure.sort(
            ([a], [b]) => played(a) - played(b) || a.i - b.i,
          )) {
            // The film goes on at least as long as the clock between two goals.
            const gap = last ? played(goal) - played(last.goal) : 0;
            const from = last ? last.at + Math.min(APART, gap / 2) : -1;
            const second = Math.max(
              moment(goal, slot, from),
              last ? last.at + 1 : 0,
            );
            at.set(goal.i, second);
            last = { goal, at: second };
            const [first] = slot.goal.marks as [Timed, Timed];
            if (played(goal) < played(first)) late++;
          }
          const whole =
            all &&
            usable.length === sheet.length &&
            usable.every((g) => g.side);
          let [us, them] = [0, 0];
          const goals = usable.flatMap(({ side, i }): AgreedGoal[] => {
            if (side === "ours") us++;
            else them++;
            const second = at.get(i);
            return side === null || second === undefined
              ? []
              : [
                  {
                    ...{ side, at: second },
                    ...(whole && { score: `${us}–${them}` }),
                  },
                ];
          });
          found = { goals, late, board: total };
        }
        best = size;
      }
  }
  return found ?? { goals: [], late: 0, board: count(board) };
}

/** A league's final score of one of our games. */
export type Final = { ours: number; theirs: number; shootout: boolean };

/**
 * Without a sheet: the board's goals of the one game on the film whose two sides add up exactly to the final, which also
 * says which side is ours. A final of two equal numbers cannot say that, and shows none. A goal is shown where its change
 * is of one, no number fell around it, the window is at most `LAG` long, and the film has something that says when.
 * `sums`: home and guest of each game.
 */
export function byFinal(board: BoardGoal[], { ours, theirs, shootout }: Final) {
  const games = [...new Set(board.map((b) => b.game))].map((game) =>
    board.filter((b) => b.game === game).sort((a, b) => a.by - b.by),
  );
  const sums = games.map((goals) =>
    (["home", "guest"] as const).map((side) =>
      count(goals.filter((g) => g.side === side)),
    ),
  );
  const none = { proven: false, sums, goals: [] as AgreedGoal[] };
  // A shootout adds one goal to the winner's final, and to no other.
  if (ours === theirs || (shootout && Math.abs(ours - theirs) !== 1))
    return none;
  const fit = games.flatMap((goals, i) => {
    const [home, guest] = sums[i] as number[];
    if (home === ours && guest === theirs)
      return { goals, us: "home" as const };
    if (home === theirs && guest === ours)
      return { goals, us: "guest" as const };
    return [];
  });
  const [only] = fit;
  if (!only || fit.length > 1) return none;
  const { us } = only;
  let { goals } = only;
  if (shootout) {
    // The winner's last number is the shootout's, put up after all else: it is no goal on the film.
    const [before, last] = [goals.at(-2), goals.at(-1) as BoardGoal];
    if (
      (last.side === us) !== ours > theirs ||
      (before && last.after < before.by)
    )
      return none;
    goals = goals.slice(0, -1);
  }
  let [mine, other, from] = [0, 0, -1];
  const shown = goals.flatMap((goal): AgreedGoal[] => {
    const side = goal.side === us ? "ours" : "theirs";
    if (side === "ours") mine += goal.count;
    else other += goal.count;
    const { marks, stood, rest, after, by } = goal;
    if (goal.count !== 1 || goal.fell || !marks || by - after > LAG) return [];
    // A stop says when only if the clock still reads it at the change: else play went on after it.
    const at = [
      stood && Math.abs(stood.left - marks[1].left) <= SPARE ? stood.at : null,
      goal.puck.at(-1),
      rest,
    ].find((t): t is number => t != null && t > from);
    if (at === undefined) return [];
    from = at;
    // Where a change of the other side may have come first or after, nobody knows the score here.
    const ordered =
      !goal.unsure &&
      goals.every(
        (o) => o.side === goal.side || o.by <= after || o.after >= by,
      );
    return [{ side, at, ...(ordered && { score: `${mine}–${other}` }) }];
  });
  return { proven: true, sums, goals: shown };
}

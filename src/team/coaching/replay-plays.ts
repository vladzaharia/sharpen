// Freeze frames use the game clock and native panorama coordinates. A lens
// or camera change never moves the event time or changes who can review it.
export type ReplayMarker = { x: number; y: number; name: string };
export type ReplayStep = {
  seconds: number;
  title: string;
  read: string;
  action: string;
  marks: ReplayMarker[];
  // Only an authored pair of goal posts may request this paused close-up.
  framing?: "net";
};
export type ReplayPlay = {
  start: number;
  end: number;
  title: string;
  focus: string;
  cue: string;
  counter: string;
  limit: string;
  drill: number;
  count: number;
  rep: string;
  steps: ReplayStep[];
};

function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
const copy = (x: unknown): x is string =>
  typeof x === "string" &&
  x.length > 0 &&
  x.length <= 420 &&
  !/https?:\/\//i.test(x);
const inside = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
const marker = (x: unknown): x is ReplayMarker =>
  record(x) &&
  Object.keys(x).length === 3 &&
  inside(x.x, 0, 3839) &&
  inside(x.y, 0, 1919) &&
  copy(x.name);
export function validPlays(
  value: unknown,
  duration: number,
): value is ReplayPlay[] {
  return (
    Array.isArray(value) &&
    value.length <= 100 &&
    value.every((play: unknown) => {
      if (
        !record(play) ||
        Object.keys(play).length !== 11 ||
        !inside(play.start, 0, duration) ||
        !inside(play.end, play.start + 0.001, duration) ||
        !Number.isInteger(play.drill) ||
        !inside(play.drill, 0, 999) ||
        !Number.isInteger(play.count) ||
        !inside(play.count, 1, 3) ||
        ![
          play.title,
          play.focus,
          play.cue,
          play.counter,
          play.limit,
          play.rep,
        ].every(copy) ||
        !Array.isArray(play.steps) ||
        !play.steps.length ||
        play.steps.length > 12
      )
        return false;
      const end = play.end;
      let last = play.start;
      return play.steps.every((step: unknown) => {
        if (
          !record(step) ||
          Object.keys(step).length !== (step.framing === "net" ? 6 : 5) ||
          !inside(step.seconds, last, end - 0.001) ||
          ![step.title, step.read, step.action].every(copy) ||
          !Array.isArray(step.marks) ||
          step.marks.length > 10 ||
          !step.marks.every(marker) ||
          (step.framing === "net" &&
            (step.marks.length !== 2 ||
              !step.marks[0] ||
              !step.marks[1] ||
              step.marks[0].x >= step.marks[1].x))
        )
          return false;
        last = step.seconds;
        return true;
      });
    })
  );
}

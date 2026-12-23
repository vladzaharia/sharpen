import { describe, expect, it, vi } from "vitest";
import { paintColors, paintVariables } from "../../../../packages/ui/src/paint";
import { gapScale } from "./gap-state";
import { type FilmEngine, Playhead, troubleOf } from "./playhead";
import css from "./plus.css?raw";
import { filmTicks, nameRows, passes } from "./ruler-state";

const source = { id: "sunday", start: 10, end: 20 };
function engine(near = true) {
  const calls: string[] = [];
  const note =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args].join(" "));
    };
  return {
    calls,
    play: note("play"),
    pause: note("pause"),
    seek: note("seek"),
    speed: note("speed"),
    near: () => near,
  } satisfies FilmEngine & { calls: string[] };
}

describe("The playhead", () => {
  it("answers before a film is loaded and hands over what was asked", () => {
    const film = new Playhead(source, 12);
    expect(film.state).toMatchObject({ seconds: 12, wanted: false });
    film.play();
    expect(film.state).toMatchObject({
      playing: true,
      wanted: true,
      loading: true,
    });
    const loaded = engine();
    film.attach(loaded);
    expect(loaded.calls).toEqual(["speed 1", "seek 12", "play"]);
    expect(film.state.playing).toBe(true);
  });

  it("plays one at a time", () => {
    const first = new Playhead(source);
    const second = new Playhead(source);
    first.play();
    second.play();
    expect([first.state.playing, second.state.playing]).toEqual([false, true]);
    second.pause();
  });

  it("follows a finger at once, asks for the picture only where it is near, and plays on", () => {
    const film = new Playhead(source);
    const loaded = engine(false);
    film.attach(loaded);
    film.play();
    loaded.calls.length = 0;
    film.scrub(14);
    film.report({ seconds: 11, playing: false, loading: false, ended: false });
    film.scrub(17);
    expect(film.state.seconds).toBe(17);
    expect(loaded.calls).toEqual(["pause"]);
    film.drop();
    expect(loaded.calls).toEqual(["pause", "seek 17", "play"]);
    film.pause();
  });

  it("stays inside its stretch and begins again after the end", () => {
    const film = new Playhead(source);
    film.seek(99);
    expect(film.state.seconds).toBe(20);
    film.report({ seconds: 20, playing: false, loading: false, ended: true });
    film.play();
    expect(film.state).toMatchObject({ seconds: 10, ended: false });
    film.pause();
  });

  it("stops with a reason and can be tried again", () => {
    const film = new Playhead(source);
    const told = vi.fn();
    film.subscribe(told);
    film.play();
    film.fail("failed");
    expect(film.state).toMatchObject({ trouble: "failed", playing: false });
    film.retry();
    expect(film.state).toMatchObject({ trouble: undefined, playing: true });
    expect(told).toHaveBeenCalled();
    film.pause();
  });

  it("loads again when it is opened after the signal was lost", () => {
    const film = new Playhead(source);
    film.open();
    film.fail("signal");
    film.open();
    expect(film.state).toMatchObject({ trouble: undefined, loading: true });
  });

  it("tells a film that was taken away from one that did not load", () => {
    expect(troubleOf({ status: 404 }, true)).toBe("gone");
    expect(troubleOf({ status: 500 }, true)).toBe("failed");
    expect(troubleOf(new TypeError("Failed to fetch"), false)).toBe("signal");
  });
});

describe("The ruler", () => {
  it("has ticks one can count at every length", () => {
    for (const span of [4, 20, 60, 300, 1200, 3600])
      expect(span / filmTicks(span)).toBeLessThanOrEqual(61);
  });

  it("turns a name at the end and puts one that would touch a row down", () => {
    expect(
      nameRows(
        [
          { left: 0, width: 50 },
          { left: 40, width: 50 },
          { left: 280, width: 60 },
        ],
        300,
      ),
    ).toEqual([
      { row: 1, turned: false },
      { row: 0, turned: false },
      { row: 0, turned: true },
    ]);
  });

  it("feels a goal, not a whistle", () => {
    const marks = [
      { at: 5, kind: "goal" as const },
      { at: 8, kind: "offside" as const },
    ];
    expect(passes(marks, 4, 6)).toBe(true);
    expect(passes(marks, 7, 9)).toBe(false);
  });
});

it("draws a gap to scale, with room on both sides", () => {
  const { share, ticks } = gapScale(3.28, 3.68);
  expect(ticks).toHaveLength(18);
  expect(share(3.68) - share(3.28)).toBeCloseTo(4 / 17);
  expect(ticks.filter(({ long }) => long)).toHaveLength(3);
});

it("gives the teal paint the same colours the system would", () => {
  const [, dark = "", light = ""] = css.split(
    /^ {2}(?:\[data-scheme="light"\] )?\[data-paint="plus"\] \{$/m,
  );
  for (const [paint, ink, rules] of [
    ["#12e8ca", "#000000", dark],
    ["#00685b", "#ffffff", light],
  ] as const) {
    const colors = paintVariables(paintColors(paint, ink));
    for (const name of ["--paint-dim", "--paint-off", "--paint-edge"])
      expect(rules).toContain(`${name}: ${colors[name]};`);
  }
});

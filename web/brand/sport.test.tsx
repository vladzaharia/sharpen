import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Crest,
  deadlineMinutes,
  GameHero,
  gameDay,
  gameTime,
  JerseyDisc,
  LineDiagram,
  ProgressDial,
  rinkPositionForSlot,
  SessionHero,
  TacticalRink,
} from "./index";

const start = Date.UTC(2026, 11, 13, 5, 30) / 1000;
const game = {
  left: { name: "City A" },
  right: { name: "City B" },
  startsAt: start,
  now: start - 38 * 60,
  timeZone: "America/Los_Angeles",
};

describe("game clock", () => {
  it("uses the game's zone at midnight and over the spring clock change", () => {
    expect(gameDay(start, game.now, game.timeZone)).toBe("Tonight");
    expect(gameDay(start, game.now, "UTC")).toBe("Today");
    expect(gameDay(start, start - 24 * 3600, game.timeZone)).toBe("Tomorrow");
    const midnight = Date.UTC(2026, 2, 8, 8) / 1000;
    expect(gameDay(midnight + 23 * 3600, midnight, game.timeZone)).toBe(
      "Tomorrow",
    );
    expect(gameDay(start, start - 10 * 86400, game.timeZone)).toBe(
      "Sat Dec 12",
    );
  });
  it("counts actual remaining minutes through puck drop", () => {
    expect(deadlineMinutes(start, start - 1)).toBe(1);
    expect(deadlineMinutes(start, start - 60)).toBe(1);
    expect(deadlineMinutes(start, start - 60.001)).toBe(2);
    expect(deadlineMinutes(start, start)).toBe(0);
    expect(deadlineMinutes(start, start + 60)).toBe(0);
    const at = (left: number) => gameTime({ ...game, now: start - left });
    expect(at(10801).detail).toBeNull();
    expect(at(3601)).toMatchObject({ ticks: null, detail: "In 1 h 1 min" });
    expect(at(3600)).toMatchObject({ ticks: 60, detail: "In 1 h" });
    expect(at(1)).toMatchObject({ ticks: 1, detail: "In 1 min" });
    expect(at(0)).toMatchObject({
      label: "Started",
      ticks: null,
      detail: "Sat Dec 12",
    });
  });
  it("shows both teams and only the supplied game facts", () => {
    const out = html(
      <GameHero {...game} rink="Rink 2" lockerRoom="lr 3" jersey="dark" />,
    );
    expect(out).toContain('aria-label="City A vs City B"');
    expect(out).toContain('aria-label="9:30 PM"');
    expect(out).toContain("In 38 min");
    expect(out.match(/data-lit=/g)).toHaveLength(38);
    expect(out.match(/rotate\(/g)).toHaveLength(60);
    expect(out.match(/facts-row__item/g)).toHaveLength(3);
    expect(out).toContain("Locker room 3");
    expect(out).toContain("Dark jersey");
    const missing = html(
      <GameHero
        {...game}
        right={{ name: " " }}
        startsAt={null}
        rink=" "
        lockerRoom=" "
        jersey="unknown"
      />,
    );
    expect(missing).not.toMatch(/sport-dial|facts-row|nr-seg/);
    expect(missing).toContain("Time to be set");
    expect(missing).toContain("Opponent");
  });
  it("never implies a start or result for a cancelled or postponed game", () => {
    for (const state of ["cancelled", "postponed"] as const) {
      const out = html(
        <GameHero {...game} state={state} score={{ left: 3, right: 1 }} />,
      );
      expect(out).toContain(state === "cancelled" ? "Cancelled" : "Postponed");
      expect(out).toContain("<s>");
      expect(out).not.toMatch(/sport-dial|In 38 min|3 to 1|Final/);
    }
  });
  it("shows a final in team order, including shutouts and unreported scores", () => {
    const score = html(
      <GameHero {...game} state="final" score={{ left: 0, right: 10 }} />,
    );
    expect(score).toContain('aria-label="0 to 10"');
    expect(score).not.toMatch(/sport-dial|9:30/);
    const noScore = html(
      <GameHero {...game} state="final" score={{ left: null, right: 0 }} />,
    );
    expect(noScore).toContain("Final");
    expect(noScore).not.toMatch(/sport-dial|nr-seg|9:30/);
  });
});

describe("work progress", () => {
  it("uses the same stage with real reviewed, total and remaining counts", () => {
    const out = html(
      <SessionHero
        title="Evening skate"
        when="Tonight"
        staff="Lee"
        total={4}
        reviewed={3}
      />,
    );
    expect(out).toContain('class="sport-stage"');
    expect(out).toContain("Evening skate");
    expect(out).toContain("Lee");
    expect(out).toContain("3<small> of 4</small>");
    expect(out).toContain("1 left");
    expect(out.match(/data-lit=/g)).toHaveLength(45);
    expect(
      html(<ProgressDial label="Reviewed" value={120} total={120} />).match(
        /data-lit=/g,
      ),
    ).toHaveLength(60);
    expect(
      html(<ProgressDial label="Reviewed" value={119} total={120} />).match(
        /data-lit=/g,
      ),
    ).toHaveLength(59);
  });
  it("never paints unknown or invalid totals as finished work", () => {
    for (const total of [undefined, null, 0, 1]) {
      const out = html(
        <SessionHero title="Practice" total={total} reviewed={2} />,
      );
      expect(out).not.toMatch(/sport-dial|Reviewed|left/);
    }
    expect(
      html(<SessionHero title="Practice" total={4} reviewed={0} />),
    ).toContain("4 left");
  });
});

describe("positions and number plates", () => {
  it("maps real places, including multi-digit lines, never guesses for spares", () => {
    expect(
      ["L12W1", "L12C", "L12W2", "P4L", "P4R", "G2", "UN3", "SC2", "SP3"].map(
        rinkPositionForSlot,
      ),
    ).toEqual(["LW", "C", "RW", "LD", "RD", "G", null, null, null]);
    expect(
      html(<LineDiagram position="W" />).match(/data-active=/g),
    ).toHaveLength(2);
    expect(
      html(<LineDiagram position="D" />).match(/data-active=/g),
    ).toHaveLength(2);
    expect(
      html(<LineDiagram position="C" />).match(/data-active=/g),
    ).toHaveLength(1);
    expect(html(<LineDiagram position="G" />)).toContain(
      'data-place="G" data-active="true"',
    );
    expect(html(<LineDiagram position="X" />)).toBe("");
  });
  it("distinguishes a blank plate from an open place and preserves zeroes", () => {
    expect(html(<JerseyDisc number={0} />)).toContain('aria-label="Jersey 0"');
    expect(html(<JerseyDisc number="00" />)).toContain(
      'aria-label="Jersey 00"',
    );
    expect(html(<JerseyDisc number={null} />)).not.toMatch(
      /Open spot|Jersey 0/,
    );
    expect(html(<TacticalRink slots={[]} />)).toBe("");
    const out = html(
      <TacticalRink
        slots={[
          { position: "C", name: "Unnumbered" },
          { position: "RW", name: "Late", number: "07", lateMinutes: 15 },
          { position: "G", name: null, onSelect: () => {} },
        ]}
      />,
    );
    expect(out).toContain('aria-label="Jersey 07"');
    expect(out).toContain("15 minutes late");
    expect(out).toContain("Open goal");
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(out.match(/<li /g)).toHaveLength(3);
  });
  it("fits initials to the plate and accepts only real hex team colours", () => {
    expect(
      html(<Crest team={{ name: "Alpine South West", colour: "#000000" }} />),
    ).toContain(">AS<");
    expect(
      html(<Crest team={{ name: "A", colour: "url(bad)" }} />),
    ).not.toContain("url(");
    for (const [colour, text] of [
      ["#ffffff", "#000"],
      ["#c9fa3d", "#000"],
      ["#757575", "#fff"],
      ["#767676", "#000"],
      ["#0000ff", "#fff"],
      ["#000000", "#fff"],
    ] as const) {
      expect(html(<Crest team={{ name: "A", colour }} />)).toContain(
        `fill="${text}"`,
      );
    }
    expect(html(<Crest team={{ name: "A" }} />)).toContain(
      'fill="var(--inverse)"',
    );
  });
});

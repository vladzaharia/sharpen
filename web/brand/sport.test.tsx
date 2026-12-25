import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Room } from "../shell/account/context";
import { SweaterHead } from "../shell/account/sweater-head";
import {
  Crest,
  deadlineMinutes,
  GameHero,
  gameDay,
  gameMatchup,
  gameTime,
  JerseyDisc,
  LineDiagram,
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
    expect(at(10801).detail).toBe("Tonight");
    expect(at(3601).detail).toBe("In 1 h 1 min");
    expect(at(3600).detail).toBe("In 1 h");
    expect(at(1).detail).toBe("In 1 min");
    expect(at(0)).toMatchObject({
      label: "Started",
      detail: "Sat Dec 12 · PT",
    });
  });
  it("distinguishes the expected end, an unreported result and a finished practice", () => {
    const late = Date.UTC(2026, 11, 13, 7, 30) / 1000;
    const timing = { ...game, startsAt: late, endsAt: late + 3600 };
    expect(gameTime({ ...timing, showEnd: true }).detail).toBe(
      "Ends Sun Dec 13 12:30\u00a0AM PT",
    );
    const running = { ...timing, now: late + 3599 };
    expect(gameTime(running)).toMatchObject({
      top: "In progress",
      detail: "Sat Dec 12 · PT",
    });
    const ended = { ...timing, now: late + 3600 };
    expect(gameTime(ended)).toMatchObject({
      stage: "ended",
      top: "Awaiting result",
      score: null,
    });
    expect(gameTime({ ...ended, state: "started", practice: true }).top).toBe(
      "Ended",
    );
  });
  it("orders the crests and decision by the fixture's actual side", () => {
    const matchup = gameMatchup({
      team: game.left,
      opponent: game.right,
      home: false,
      status: "final",
      result: {
        goalsFor: 3,
        goalsAgainst: 2,
        decidedIn: "OT",
        unofficial: true,
      },
    });
    const htmlScore = html(<GameHero {...game} {...matchup} />);
    expect(htmlScore).toContain('aria-label="City B vs City A"');
    expect(htmlScore).toContain('aria-label="2 to 3"');
    expect(htmlScore).toContain('<span class="sr-only">Won in overtime</span>');
    expect(htmlScore).toContain("Unofficial");
    expect(htmlScore).toContain("Away");
    expect(htmlScore).not.toContain("Dark jersey");
    expect(
      gameTime({ ...game, state: "forfeit", score: { left: 0, right: 1 } })
        .detail,
    ).toBe("Lost, forfeit");
    expect(html(<GameHero {...game} state="forfeit" />)).toContain("Forfeit");
    expect(
      gameTime({ ...game, state: "final", score: { left: 0, right: 0 } })
        .detail,
    ).toBe("Tied");
    expect(
      gameTime({
        ...game,
        state: "final",
        score: { left: 1, right: 2, decidedIn: "SO" },
      }),
    ).toMatchObject({ detail: "Lost SO", spoken: "Lost in a shootout" });
  });
  it("keeps our club first when the fixture side and decision are unknown", () => {
    for (const decidedIn of ["unknown", "REG", "constructor", null]) {
      const matchup = gameMatchup({
        team: game.left,
        opponent: game.right,
        home: null,
        result: { goalsFor: 2, goalsAgainst: 0, decidedIn },
      });
      const out = html(
        <GameHero {...game} {...matchup} jersey="dark" lockerRoom="4" />,
      );
      expect(out).toContain('aria-label="City A vs City B"');
      expect(out).toContain('aria-label="2 to 0"');
      expect(out).toContain(">Won</span>");
      expect(out).not.toMatch(
        /Home|Away|Dark jersey|Locker room|REG|constructor|unknown/,
      );
    }
  });
  it("shows both teams and only the supplied game facts", () => {
    const out = html(
      <GameHero {...game} rink="Rink 2" lockerRoom="lr 3" jersey="dark" />,
    );
    expect(out).toContain('aria-label="City A vs City B"');
    expect(out).toContain('aria-label="9:30 PM"');
    expect(out).toContain("In 38 min");
    expect(out).toContain("Sat Dec 12 · PT");
    expect(out).not.toMatch(/data-lit=|sport-dial/);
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
    expect(score).toContain("9:30\u00a0PM PT");
    expect(score).not.toMatch(/sport-dial|aria-label="9:30 PM"/);
    const noScore = html(
      <GameHero {...game} state="final" score={{ left: null, right: 0 }} />,
    );
    expect(noScore).toContain("Final");
    expect(noScore).toContain("No score reported");
    expect(noScore).not.toMatch(/sport-dial|nr-seg/);
  });
});

describe("work progress", () => {
  it("uses real reviewed and total counts without a gauge", () => {
    const out = html(
      <SessionHero
        title="Evening skate"
        when="Tonight"
        staff="Lee"
        total={4}
        reviewed={3}
      />,
    );
    expect(out).toContain("Evening skate");
    expect(out).toContain("Lee");
    expect(out).toContain("3 of 4 reviewed");
    expect(out).not.toMatch(/data-lit|sport-dial|sport-stage/);
    expect(
      html(<SessionHero title="Practice" total={120} reviewed={119} />),
    ).toContain("119 of 120 reviewed");
    expect(
      html(<SessionHero title="Practice" total={120} reviewed={120} />),
    ).toContain("120 of 120 reviewed");
  });
  it("never paints unknown or invalid totals as finished work", () => {
    for (const total of [undefined, null, 0, 1, NaN, 3.5]) {
      const out = html(
        <SessionHero title="Practice" total={total} reviewed={2} />,
      );
      expect(out).not.toMatch(/sport-dial|reviewed|left/);
    }
    expect(
      html(<SessionHero title="Practice" total={4} reviewed={0} />),
    ).toContain("0 of 4 reviewed");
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
    // Without a number it is the plain plate with its dash, never an empty box.
    const none = html(<JerseyDisc number={null} />);
    expect(none).toContain("ui-plate__none");
    expect(none).not.toMatch(/Open spot|Jersey 0|jersey-disc--blank|#/);
    const head = html(
      <Room.Provider
        value={{ guild: "g", view: undefined, open() {}, back() {} }}
      >
        <SweaterHead name="Kim Lee" colors={{}} sweater="a" />
      </Room.Provider>,
    );
    expect(head).toContain("shell-account__blank");
    expect(head).toContain("<b>Lee</b>");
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
    expect(out).toContain(
      'aria-label="Right wing, Late, 07, late, 15 minutes late"',
    );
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
      'fill="currentColor"',
    );
  });
});

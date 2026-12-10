import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CapacityTicks } from "./capacity-ticks";
import { DayBlock } from "./day-block";
import {
  HEADCOUNT_MIN_PX,
  HeadcountBar,
  headcountLegend,
  headcountSegments,
} from "./headcount-bar";
import { countRoll, MOTION, play, prefersReducedMotion } from "./motion";
import {
  digitPaths,
  litSegments,
  SegmentScore,
  SegmentTime,
  segmentLayout,
} from "./segment";

const LIT: Record<string, string> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abdeg",
  "3": "abcdg",
  "4": "bcfg",
  "5": "acdfg",
  "6": "acdefg",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
};
const reduced = { matchMedia: () => ({ matches: true }) } as unknown as Window;
const motion = { matchMedia: () => ({ matches: false }) } as unknown as Window;

describe("segment digits", () => {
  it("lights the right segments for 0 to 9 and draws nothing unlit", () => {
    for (const [digit, lit] of Object.entries(LIT)) {
      expect([...litSegments(digit)].sort().join("")).toBe(lit);
      expect(digitPaths(digit, 0)).toHaveLength(lit.length);
    }
  });
  it("draws a 1 narrower than any other digit", () => {
    expect(segmentLayout("1").width).toBeLessThan(segmentLayout("8").width);
  });
  it("gives the plain value as accessible text", () => {
    expect(
      renderToStaticMarkup(<SegmentTime time="10:15" period="PM" />),
    ).toContain('aria-label="10:15 PM"');
    expect(renderToStaticMarkup(<SegmentScore home={5} away={3} />)).toContain(
      'aria-label="5 to 3"',
    );
  });
  it("skips characters it cannot draw and keeps the raw label", () => {
    const pm = renderToStaticMarkup(<SegmentTime time="10:15 PM" />);
    expect(pm).toContain('aria-label="10:15 PM"');
    expect(segmentLayout("10:15 PM")).toEqual(segmentLayout("10:15"));
    expect(segmentLayout("7.30")).toEqual(segmentLayout("730"));
  });
  it("sizes hero and compact", () => {
    expect(
      renderToStaticMarkup(<SegmentTime time="9:00" size="compact" />),
    ).toContain("nr-seg--compact");
  });
});

describe("headcount bar", () => {
  const counts = { in: 12, maybe: 0, out: 3, noReply: 1 };
  it("omits zero segments", () => {
    expect(headcountSegments(counts).map((s) => s.key)).toEqual([
      "in",
      "out",
      "noReply",
    ]);
  });
  it("never draws a non-zero segment under 4 px", () => {
    expect(HEADCOUNT_MIN_PX).toBe(4);
    const html = renderToStaticMarkup(<HeadcountBar counts={counts} />);
    expect(html.match(/min-inline-size:4px/g)).toHaveLength(3);
  });
  it("lists words and counts, and the waitlist only when given", () => {
    expect(headcountLegend(counts).map((e) => e.label)).toEqual([
      "In",
      "Maybe",
      "Out",
      "No reply",
    ]);
    const html = renderToStaticMarkup(
      <HeadcountBar counts={{ ...counts, waitlist: 2 }} />,
    );
    expect(html).toContain("In <b>12</b>");
    expect(html).toContain("Waitlist <b>2</b>");
  });
});

describe("capacity ticks and day block", () => {
  it("reads 'Skaters 15 of 15' with a tick per spot", () => {
    const html = renderToStaticMarkup(
      <CapacityTicks label="Skaters" filled={15} capacity={15} />,
    );
    expect(html).toContain("Skaters <b>15</b> of 15");
    expect(html.match(/<i/g)).toHaveLength(15);
  });
  it("lights only the filled ticks", () => {
    const html = renderToStaticMarkup(
      <CapacityTicks label="Goalies" filled={3} capacity={5} />,
    );
    expect(html.match(/<i/g)).toHaveLength(5);
    expect(html.match(/class="on"/g)).toHaveLength(3);
  });
  it("marks today", () => {
    expect(
      renderToStaticMarkup(<DayBlock weekday="Thu" date={10} today />),
    ).toContain('aria-current="date"');
  });
});

describe("motion", () => {
  it("uses the shared easing and a 160 to 220 ms entrance", () => {
    expect(MOTION.ease).toBe("cubic-bezier(.2,.8,.2,1)");
    expect(MOTION.enterMs).toBeGreaterThanOrEqual(160);
    expect(MOTION.enterMs).toBeLessThanOrEqual(220);
  });
  it("plays nothing under reduced motion", () => {
    const animate = vi.fn();
    expect(prefersReducedMotion(reduced)).toBe(true);
    expect(play({ animate } as unknown as Element, "pop", reduced)).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    play({ animate } as unknown as Element, "pop", motion);
    expect(animate).toHaveBeenCalledOnce();
  });
  it("shows the final number at once under reduced motion", () => {
    const el = { textContent: "" };
    countRoll(el, 15, 0, reduced);
    expect(el.textContent).toBe("15");
  });
  it("cancels an earlier roll when a new one starts on the same element", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const el = { textContent: "" };
    countRoll(el, 10, 0, motion);
    vi.advanceTimersByTime(MOTION.countMs / 2);
    countRoll(el, 4, 0, motion);
    vi.advanceTimersByTime(MOTION.countMs / 2);
    expect(el.textContent).not.toBe("10");
    vi.advanceTimersByTime(MOTION.countMs / 2);
    expect(el.textContent).toBe("4");
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it("returns a cancel that stops the roll", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const el = { textContent: "" };
    const cancel = countRoll(el, 15, 0, motion);
    cancel();
    el.textContent = "x";
    vi.advanceTimersByTime(MOTION.countMs);
    expect(el.textContent).toBe("x");
    expect(countRoll(el, 3, 0, reduced)).toBeTypeOf("function");
    expect(el.textContent).toBe("3");
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it("reaches the final number without a frame", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const el = { textContent: "" };
    countRoll(el, 15, 0, motion);
    vi.advanceTimersByTime(MOTION.countMs);
    expect(el.textContent).toBe("15");
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

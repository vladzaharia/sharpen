import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CapacityTicks } from "./capacity-ticks";
import { clockFeature } from "./clock-feature";
import { DayBlock } from "./day-block";
import { HeadcountBar, headcountLegend } from "./headcount-bar";
import { countRoll, MOTION, play, prefersReducedMotion } from "./motion";
import { SegmentScore, SegmentTime } from "./segment";

const reduced = { matchMedia: () => ({ matches: true }) } as unknown as Window;
const motion = { matchMedia: () => ({ matches: false }) } as unknown as Window;

describe("game numbers", () => {
  it("selects exactly the seven clock sets across the range of a draw", () => {
    const sets = [
      "normal",
      '"ss01"',
      '"ss02"',
      '"ss03"',
      '"ss04"',
      '"ss05"',
      '"ss06"',
    ];
    for (const [i, set] of sets.entries()) {
      expect(clockFeature(i / sets.length)).toBe(set);
      expect(clockFeature((i + 0.99) / sets.length)).toBe(set);
    }
  });
  it("renders all ten digits in the shared display face", () => {
    for (let i = 0; i < 10; i++) {
      const out = renderToStaticMarkup(<SegmentScore home={i} away={9 - i} />);
      expect(out).toContain(`${i}–${9 - i}`);
      expect(out).toContain(`aria-label="${i} to ${9 - i}"`);
      expect(out).not.toContain("<svg");
      expect(out).not.toContain("font-feature-settings");
    }
  });
  it("supports the clock's non-breaking space, a separate period and no period", () => {
    for (const time of [
      <SegmentTime key="a" time="10:15" period="PM" />,
      <SegmentTime key="b" time="10:15 PM" />,
      <SegmentTime key="c" time={"10:15\u00a0PM"} />,
    ]) {
      const out = renderToStaticMarkup(time);
      expect(out).toContain('aria-label="10:15 PM"');
      expect(out).toContain("10:15<small> PM</small>");
    }
    const digits = renderToStaticMarkup(
      <SegmentTime time="9:00" size="compact" />,
    );
    expect(digits).toContain("nr-seg--compact");
    expect(digits).not.toContain("<small>");
    expect(digits).toContain(">9:00<");
  });
  it("keeps the original instant and the game's local time", () => {
    const iso = "2026-12-13T05:30:00.000Z";
    const out = renderToStaticMarkup(
      <SegmentTime time="9:30" period="PM" dateTime={iso} />,
    );
    expect(out).toContain(iso);
    expect(out).toContain('aria-label="9:30 PM"');
  });
});

describe("headcount", () => {
  const counts = { in: 12, maybe: 0, out: 3, noReply: 1 };
  it("keeps each total beside its label, including zeroes", () => {
    const out = renderToStaticMarkup(<HeadcountBar counts={counts} roll />);
    expect(out).toContain("<li>Maybe <b>0</b></li>");
    expect(out).toContain("<li>No reply <b>1</b></li>");
    expect(out.match(/<li>/g)).toHaveLength(4);
    expect(out).not.toMatch(/<i\b|Waitlist/);
  });
  it("keeps an empty waitlist when the game provides one", () => {
    const out = renderToStaticMarkup(
      <HeadcountBar counts={{ ...counts, waitlist: 0 }} />,
    );
    expect(out).toContain("<li>Waitlist <b>0</b></li>");
    expect(out.match(/<li>/g)).toHaveLength(5);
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
  it("marks today and separates the spoken weekday and date", () => {
    const day = renderToStaticMarkup(
      <DayBlock weekday="Thu" date={10} today />,
    );
    expect(day).toContain('aria-current="date"');
    expect(day.replace(/<[^>]+>/g, "")).toBe("Thu 10");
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
  it("never fades a number or receipt while calling attention to it", () => {
    const animate = vi.fn<Element["animate"]>();
    for (const kind of ["count", "pop", "receipt"] as const)
      play({ animate }, kind, motion);
    for (const [frames] of animate.mock.calls) {
      expect(frames).toBeInstanceOf(Array);
      for (const frame of frames as Keyframe[])
        expect(frame).not.toHaveProperty("opacity");
    }
  });
  it("does not move controls or their parent cards", () => {
    const animate = vi.fn();
    const button = { animate, matches: () => true } as unknown as Element;
    expect(play(button, "pop", motion)).toBeNull();
    const panel = { animate, querySelector: () => ({}) } as unknown as Element;
    expect(play(panel, "pop", motion)).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
  it("shows the final number at once under reduced motion", () => {
    const el = { textContent: "" };
    countRoll(el, 15, 0, reduced);
    expect(el.textContent).toBe("15");
  });
  it("replaces a running animation without delaying a count or showing intermediate values", () => {
    const first = { cancel: vi.fn() };
    const second = { cancel: vi.fn() };
    const animate = vi
      .fn<Element["animate"]>()
      .mockReturnValueOnce(first as unknown as Animation)
      .mockReturnValueOnce(second as unknown as Animation);
    const el = { textContent: "", animate };
    countRoll(el, 10, 0, motion);
    expect(el.textContent).toBe("10");
    const cancel = countRoll(el, 4, 10, motion);
    expect(first.cancel).toHaveBeenCalledOnce();
    expect(el.textContent).toBe("4");
    cancel();
    expect(second.cancel).toHaveBeenCalledOnce();
    expect(el.textContent).toBe("4");
    countRoll(el, 4, 4, motion);
    expect(animate).toHaveBeenCalledTimes(2);
  });
  it("cancels an active animation and removes the listener when motion is reduced", () => {
    const media = Object.assign(new EventTarget(), { matches: false });
    const win = { matchMedia: () => media } as unknown as Window;
    const animation = Object.assign(new EventTarget(), {
      cancel: vi.fn(() => animation.dispatchEvent(new Event("cancel"))),
    });
    play({ animate: () => animation as unknown as Animation }, "count", win);
    media.matches = true;
    media.dispatchEvent(new Event("change"));
    media.dispatchEvent(new Event("change"));
    expect(animation.cancel).toHaveBeenCalledOnce();
  });
  it("writes the new count without an animation API", () => {
    const el = { textContent: "" };
    countRoll(el, 15, 0, motion);
    expect(el.textContent).toBe("15");
  });
});

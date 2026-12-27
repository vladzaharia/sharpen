import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Bar } from "../web/shell/bar";
import { signalWords } from "../web/shell/signal-words";
import { tally } from "../web/shell/stage";

const job = (id: string, until?: number) => ({ id, place: id, rank: 0, until });
const [a, b, c] = [job("a"), job("b"), job("c", 100)];

describe("the slats of Next", () => {
  it("lights one for a job that is done and keeps it in the count", () => {
    const first = tally([], [a, b], 0);
    expect(first).toMatchObject({ left: 2, done: 0 });
    const second = tally(first.seen, [b], 0);
    expect(second).toMatchObject({ left: 1, done: 1 });
    expect(tally(second.seen, [], 0)).toMatchObject({ left: 0, done: 2 });
  });

  it("adds a job that comes up meanwhile", () => {
    const { seen, done, left } = tally([a, b], [b, c], 0);
    expect([seen.length, done, left]).toEqual([3, 1, 2]);
  });

  it("does not light one whose time was up", () => {
    expect(tally([a, c], [a], 200)).toMatchObject({ left: 1, done: 0 });
  });

  it("starts anew with the jobs that come after the last one", () => {
    expect(tally([a, b], [c], 0)).toEqual({ seen: [c], left: 1, done: 0 });
  });
});

describe("the words of the lost signal", () => {
  const now = new Date(2026, 11, 22, 18, 0).getTime();
  const base = { on: false, waiting: 0, sent: 0, still: false };

  it("says when the page was saved, and on another day which one", () => {
    const today = new Date(2026, 11, 22, 17, 40).getTime();
    expect(signalWords({ ...base, savedAt: today }, now)[1]).toMatch(
      /^Saved at 5:40.PM\.$/,
    );
    const earlier = new Date(2026, 11, 20, 17, 40).getTime();
    expect(signalWords({ ...base, savedAt: earlier }, now)[1]).toBe(
      "Saved Dec 20.",
    );
  });

  it("counts what waits before anything else, and what was sent", () => {
    expect(signalWords({ ...base, savedAt: now, waiting: 2 }, now)).toEqual([
      "No signal.",
      "2 to send.",
    ]);
    expect(signalWords({ ...base, on: true, sent: 2 }, now)).toEqual([
      "Back.",
      "2 sent.",
    ]);
    expect(signalWords({ ...base, still: true }, now)).toEqual([
      "Still no signal.",
    ]);
  });
});

describe("the bar", () => {
  const place = (id: string, name: string) => ({
    id,
    name,
    group: "training" as const,
    sign: "icon:route" as const,
    to: `/${id}`,
  });
  const draw = (level: "plus" | "basic" | undefined, training = true) =>
    html(
      <Bar
        places={{
          next: "/",
          main: place("calendar", "Calendar"),
          training: training ? place("drills", "Drills") : undefined,
        }}
        level={level}
        at="next"
        count={tally([a], [b], 0)}
        hrefOf={(to) => to}
        onGo={() => {}}
        onEverything={() => {}}
      />,
    );

  it("names the third place by what the team has, and not before it is known", () => {
    expect(draw("plus")).toContain("Hone+");
    expect(draw("basic")).toContain("Training");
    expect(draw("basic")).not.toContain("Hone");
    expect(draw(undefined)).not.toMatch(/Hone|Training/);
    expect(draw("plus", false)).not.toContain("Hone");
  });

  it.each([
    ["plus", /Hone\+/],
    ["training", />Training</],
    [undefined, undefined],
    ["rubbish", undefined],
  ])("says what was here last (%s) before the team is known", (kept, word) => {
    vi.stubGlobal("document", {
      documentElement: { dataset: { training: kept } },
    });
    const bar = draw(undefined);
    vi.unstubAllGlobals();
    if (word) expect(bar).toMatch(word);
    else expect(bar).not.toMatch(/Hone|Training/);
  });

  it("marks one place, and says what is left in words", () => {
    const bar = draw("basic");
    expect(bar.match(/aria-current="page"/g)).toHaveLength(1);
    expect(bar).toContain(", 1 left");
  });
});

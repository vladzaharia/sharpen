import { runInDurableObject, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newsDue, newsFor } from "../src/core/news";
import { writeTourProgress } from "../src/core/tour-progress";
import {
  DEMO_TOUR,
  mergeProgress,
  onPage,
  resumeStep,
  shouldOffer,
  TOUR_PAGES,
  TOUR_SHELL,
  TOURS,
  type TourDescriptor,
  type TourProgress,
  tourProblems,
  toursFor,
} from "../src/core/tours";
import type { Actor } from "../src/settings";
import {
  arrival,
  canGoBack,
  IDLE,
  isLast,
  moved,
  position,
  stepAnchor,
  type TourAction,
  tourReducer,
} from "../web/tour/machine";
import { placeCard } from "../web/tour/place";
import { guildId, nextId, turnTeamsOff, userId, workshop } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";
import { brokenMode } from "./team-stub";

const tour: TourDescriptor = {
  id: "test",
  overview: true,
  module: "sharpening",
  ranks: ["administrator"],
  version: 1,
  where: "/hollows",
  steps: ["a", "b", "c", "d"].map((anchor) => ({
    route: "/hollows" as const,
    anchor,
    kind: "point" as const,
    title: `Step ${anchor}`,
  })),
};
const run = (...actions: TourAction[]) => actions.reduce(tourReducer, IDLE);
const start: TourAction = { type: "start", tour };

describe("tour reducer", () => {
  it("starts by looking for the first anchor and shows it once found", () => {
    const seeking = run(start);
    expect(seeking).toMatchObject({
      phase: "seeking",
      index: 0,
      outcome: null,
    });
    const shown = run(start, { type: "found" });
    expect(shown.phase).toBe("showing");
    expect(position(shown)).toEqual({ n: 1, of: 4 });
    expect(canGoBack(shown)).toBe(false);
    expect(isLast(shown)).toBe(false);
  });
  it("a tour without steps ends quietly", () => {
    expect(run({ type: "start", tour: { ...tour, steps: [] } })).toMatchObject({
      phase: "idle",
      outcome: "quiet",
    });
  });
  it("can start part way and clamps the step", () => {
    expect(run({ type: "start", tour, at: 2 }).index).toBe(2);
    expect(run({ type: "start", tour, at: 9 }).index).toBe(3);
  });
  it("next goes forward and the last next is done", () => {
    const s = run(start, { type: "found" }, { type: "next" });
    expect(s).toMatchObject({ index: 1, phase: "seeking", dir: 1 });
    const last = run(
      start,
      { type: "found" },
      { type: "next" },
      { type: "found" },
      { type: "next" },
      { type: "found" },
      { type: "next" },
      { type: "found" },
    );
    expect(isLast(last)).toBe(true);
    expect(tourReducer(last, { type: "next" })).toMatchObject({
      phase: "idle",
      outcome: "done",
    });
  });
  it("back returns to the step before and does nothing on the first", () => {
    const second = run(
      start,
      { type: "found" },
      { type: "next" },
      { type: "found" },
    );
    expect(tourReducer(second, { type: "back" })).toMatchObject({
      index: 0,
      dir: -1,
      phase: "seeking",
    });
    const first = run(start, { type: "found" });
    expect(tourReducer(first, { type: "back" })).toBe(first);
  });
  it("skip moves on like next; close dismisses; stop ends quietly", () => {
    const shown = run(start, { type: "found" });
    expect(tourReducer(shown, { type: "skip" }).index).toBe(1);
    expect(tourReducer(shown, { type: "close" })).toMatchObject({
      phase: "idle",
      outcome: "dismissed",
    });
    expect(tourReducer(shown, { type: "stop" }).outcome).toBe("quiet");
  });
  it("next, back and skip wait while the anchor is sought", () => {
    const seeking = run(start);
    for (const type of ["next", "back", "skip"] as const)
      expect(tourReducer(seeking, { type })).toBe(seeking);
  });
  it("a missing anchor skips that step and is left out of the count", () => {
    const s = run(
      start,
      { type: "found" },
      { type: "next" },
      { type: "missing" },
    );
    expect(s).toMatchObject({ index: 2, phase: "seeking", skipped: [1] });
    const shown = tourReducer(s, { type: "found" });
    expect(position(shown)).toEqual({ n: 2, of: 3 });
    // Back passes over the missing step too.
    expect(tourReducer(shown, { type: "back" }).index).toBe(0);
  });
  it("backing into a missing first step returns to the step it came from", () => {
    const s = run(
      { type: "start", tour, at: 1 },
      { type: "found" },
      { type: "back" },
      { type: "missing" },
    );
    expect(s).toMatchObject({ index: 1, dir: 1, skipped: [0] });
  });
  it("a missing last step never records a completion", () => {
    const s = run(
      { type: "start", tour, at: 2 },
      { type: "found" },
      { type: "next" },
      { type: "missing" },
    );
    expect(s).toMatchObject({ phase: "idle", outcome: "quiet" });
  });
  it("ends quietly when fewer than two steps could be shown", () => {
    const s = run(
      start,
      { type: "missing" },
      { type: "missing" },
      { type: "missing" },
    );
    expect(s).toMatchObject({ phase: "idle", outcome: "quiet" });
    const two: TourDescriptor = { ...tour, steps: tour.steps.slice(0, 2) };
    expect(run({ type: "start", tour: two }, { type: "missing" }).outcome).toBe(
      "quiet",
    );
  });
  it("hides under a dialog and comes back when it closes", () => {
    const shown = run(start, { type: "found" });
    const hidden = tourReducer(shown, { type: "dialog", open: true });
    expect(hidden).toMatchObject({ hidden: true, phase: "showing", index: 0 });
    expect(tourReducer(hidden, { type: "dialog", open: true })).toBe(hidden);
    expect(tourReducer(hidden, { type: "dialog", open: false }).hidden).toBe(
      false,
    );
  });
  it("a used do step goes on and waits for its page; Skip does not wait", () => {
    const shown = run(start, { type: "found" });
    expect(tourReducer(shown, { type: "used" })).toMatchObject({
      index: 1,
      phase: "seeking",
      wait: true,
    });
    expect(tourReducer(shown, { type: "skip" }).wait).toBe(false);
    expect(tourReducer(run(start), { type: "used" })).toEqual(run(start));
  });
  it("a removed anchor sends the step back to seeking, then on as missing", () => {
    const shown = run(
      start,
      { type: "found" },
      { type: "next" },
      { type: "found" },
    );
    const lost = tourReducer(shown, { type: "lost" });
    expect(lost).toMatchObject({ index: 1, phase: "seeking" });
    expect(tourReducer(lost, { type: "missing" })).toMatchObject({
      index: 2,
      skipped: [1],
    });
    expect(tourReducer(run(start), { type: "lost" })).toEqual(run(start));
  });
  it("jumps forward only", () => {
    const second = run(
      start,
      { type: "found" },
      { type: "next" },
      { type: "found" },
    );
    expect(tourReducer(second, { type: "jump", to: 3 })).toMatchObject({
      index: 3,
      phase: "seeking",
    });
    expect(tourReducer(second, { type: "jump", to: 0 })).toBe(second);
    expect(tourReducer(second, { type: "jump", to: 9 })).toBe(second);
  });
  it("an ended tour ignores everything but a new start", () => {
    const ended = run(start, { type: "close" });
    for (const action of [
      { type: "next" },
      { type: "found" },
      { type: "missing" },
      { type: "dialog", open: true },
    ] as TourAction[])
      expect(tourReducer(ended, action)).toBe(ended);
    expect(tourReducer(ended, start).phase).toBe("seeking");
  });
});

describe("tours across pages", () => {
  const pages: TourDescriptor = {
    ...tour,
    steps: [
      { route: "/hollows", anchor: "a", kind: "point", title: "A" },
      { route: "/hollows", anchor: "b", kind: "do", title: "B" },
      { route: "/games/$gameId", anchor: "c", kind: "point", title: "C" },
      { route: "/requests", anchor: "d", kind: "point", title: "D" },
    ],
  };
  const go = (...actions: TourAction[]) =>
    actions.reduce(
      tourReducer,
      tourReducer(IDLE, { type: "start", tour: pages }),
    );
  const none = new Map<number, string>();
  it("matches router paths, with a parameter standing for one segment", () => {
    expect(onPage("/games/$gameId", "/games/42")).toBe(true);
    expect(onPage("/games/$gameId", "/games")).toBe(false);
    expect(onPage("/hollows", "/hollows/")).toBe(true);
    expect(onPage("/hollows", "/requests")).toBe(false);
  });
  it("opens a fixed page on Next and waits for a do step to arrive", () => {
    // On the step's page: look for the anchor.
    expect(arrival(go(), "/hollows", none)).toEqual({ kind: "here" });
    // Used do step to a page the engine cannot name: wait for the person.
    const used = go(
      { type: "found" },
      { type: "next" },
      { type: "found" },
      { type: "used" },
    );
    expect(used.index).toBe(2);
    expect(arrival(used, "/hollows", none)).toEqual({ kind: "wait" });
    // Skipped instead: nothing to open, so the step is missing.
    const skipped = go(
      { type: "found" },
      { type: "next" },
      { type: "found" },
      { type: "skip" },
    );
    expect(arrival(skipped, "/hollows", none)).toEqual({ kind: "missing" });
    // Next from the game page opens Requests.
    const last = tourReducer(tourReducer(used, { type: "found" }), {
      type: "next",
    });
    expect(arrival(last, "/games/42", none)).toEqual({
      kind: "open",
      to: "/requests",
    });
    // Back returns to the game the step showed on.
    const back = tourReducer(tourReducer(last, { type: "found" }), {
      type: "back",
    });
    expect(arrival(back, "/requests", new Map([[2, "/games/42"]]))).toEqual({
      kind: "open",
      to: "/games/42",
    });
  });
  it("a page the tour does not name ends it; a later step's page jumps there", () => {
    const shown = go({ type: "found" });
    expect(moved(shown, "/hollows")).toBeNull();
    expect(moved(shown, "/requests")).toEqual({ type: "jump", to: 3 });
    expect(moved(shown, "/games/7")).toEqual({ type: "jump", to: 2 });
    expect(moved(shown, "/settings")).toEqual({ type: "stop" });
    expect(moved(IDLE, "/settings")).toBeNull();
    const ended = tourReducer(shown, { type: "stop" });
    expect(ended).toMatchObject({ phase: "idle", outcome: "quiet" });
  });
  it("resumes a started tour at its stored step of the current version", () => {
    const at = (
      status: TourProgress["status"],
      version: number,
      step: number,
    ) => ({
      status,
      version,
      step,
      updatedAt: 1,
    });
    expect(resumeStep(pages, at("started", 1, 3))).toBe(3);
    expect(resumeStep(pages, at("started", 0, 3))).toBe(0);
    expect(resumeStep(pages, at("dismissed", 1, 3))).toBe(0);
    expect(resumeStep(pages, at("started", 1, 9))).toBe(0);
    expect(resumeStep(pages, undefined)).toBe(0);
    expect(tourReducer(IDLE, { type: "start", tour: pages, at: 3 }).index).toBe(
      3,
    );
  });
  it("uses the narrow anchor on a phone where one is set", () => {
    const step = { anchor: "nav-requests", narrowAnchor: "menu" };
    expect(stepAnchor(step, true)).toBe("menu");
    expect(stepAnchor(step, false)).toBe("nav-requests");
    expect(stepAnchor({ anchor: "a" }, true)).toBe("a");
  });
});

describe("tour progress rules", () => {
  const at = (
    status: TourProgress["status"],
    version = 1,
    step = 0,
  ): TourProgress => ({ status, version, step, updatedAt: 1 });
  it("never downgrades within a version", () => {
    const done = at("done");
    expect(mergeProgress(done, at("started"))).toBe(done);
    expect(mergeProgress(done, at("dismissed"))).toBe(done);
    const dismissed = at("dismissed");
    expect(mergeProgress(dismissed, at("started"))).toBe(dismissed);
    expect(mergeProgress(dismissed, at("done")).status).toBe("done");
    expect(mergeProgress(undefined, at("started")).status).toBe("started");
  });
  it("a later version starts afresh; an earlier one is ignored", () => {
    expect(mergeProgress(at("done", 1), at("started", 2))).toMatchObject({
      status: "started",
      version: 2,
    });
    const v2 = at("started", 2);
    expect(mergeProgress(v2, at("done", 1))).toBe(v2);
  });
  it("offers a tour never seen, seen in an earlier version, or never finished", () => {
    expect(shouldOffer({ version: 1 }, undefined)).toBe(true);
    expect(shouldOffer({ version: 1 }, at("done"))).toBe(false);
    expect(shouldOffer({ version: 1 }, at("dismissed"))).toBe(false);
    expect(shouldOffer({ version: 2 }, at("done"))).toBe(true);
    // A started tour that ended quietly, or whose tab closed, is offered again.
    expect(shouldOffer({ version: 1 }, at("started"))).toBe(true);
  });
  it("filters by module and rank", () => {
    const team: TourDescriptor = {
      ...tour,
      id: "t",
      module: "team",
      ranks: ["captain"],
    };
    const both = [tour, team];
    const ids = (modules: string[], ranks: ("administrator" | "captain")[]) =>
      toursFor(both, { modules: new Set(modules), ranks: new Set(ranks) }).map(
        (t) => t.id,
      );
    expect(ids(["sharpening", "team"], ["administrator"])).toEqual(["test"]);
    expect(ids(["sharpening"], ["captain"])).toEqual([]);
    expect(ids(["sharpening", "team"], ["captain", "administrator"])).toEqual([
      "test",
      "t",
    ]);
    const offers = toursFor([{ ...tour, requires: ["team"] }], {
      modules: new Set(["sharpening"]),
      ranks: new Set(["administrator"]),
    });
    expect(offers).toEqual([]);
  });
});

describe("tour checks", () => {
  const anchors = new Map([
    [
      "apps/sharpening/rings-page.tsx",
      new Set([
        "hollows-start",
        "hollows-availability",
        "hollows-record",
        "hollows-ring",
      ]),
    ],
    ["apps/sharpening/ring-panes.tsx", new Set(["availability-save"])],
    ["apps/sharpening/requests-page.tsx", new Set(["requests-list"])],
    ["workspace.tsx", new Set(["nav-requests"])],
  ]);
  const pages = new Set(Object.keys(TOUR_PAGES));
  it("the demo tour passes", () => {
    expect(tourProblems([DEMO_TOUR], anchors, pages)).toEqual([]);
  });
  it("fails a planted bad anchor, one on another page's file, and a page that is not a route", () => {
    const planted = {
      ...DEMO_TOUR,
      steps: [
        { ...DEMO_TOUR.steps[0], anchor: "nowhere" },
        // A shell anchor is on every page; a Hollows anchor is not on Games.
        { ...DEMO_TOUR.steps[1], anchor: "nav-requests" },
        { ...DEMO_TOUR.steps[2], route: "/games" },
        ...DEMO_TOUR.steps.slice(3, 5),
        { ...DEMO_TOUR.steps[5], route: "/hollows" },
      ],
    } as TourDescriptor;
    const without = new Set([...pages].filter((page) => page !== "/league"));
    expect(tourProblems([planted], anchors, without)).toEqual([
      "page /league: not a route",
      'tour demo step 1: no data-tour="nowhere" on /hollows in the web source',
      'tour demo step 3: no data-tour="hollows-availability" on /games in the web source',
      'tour demo step 6: no data-tour="requests-list" on /hollows in the web source',
    ]);
  });
  it("keeps server settings in Front Office and limited to administrators", () => {
    const server = {
      ...DEMO_TOUR,
      module: "server",
      ranks: ["administrator"],
    } as const;
    const viewer = {
      modules: new Set<string>(),
      ranks: new Set(["administrator", "manager"] as const),
    };
    expect(tourProblems([server], anchors, pages)).toEqual([]);
    expect(toursFor([server], viewer)).toEqual([server]);
    for (const invalid of [
      { ...server, surface: "player" },
      { ...server, ranks: ["administrator", "manager"] },
      { ...server, requires: ["team"] },
    ] satisfies TourDescriptor[]) {
      expect(tourProblems([invalid], anchors, pages)).toContain(
        "tour demo: server tours require Front Office administrator access only",
      );
      expect(toursFor([invalid], viewer)).toEqual([]);
    }
  });
  it("fails an unknown module, rank or page, bad copy and a duplicate id", () => {
    const bad = {
      ...DEMO_TOUR,
      module: "billing",
      requires: ["payroll"],
      ranks: ["owner"],
      where: "/requests",
      steps: [
        {
          ...DEMO_TOUR.steps[0],
          title: "A title of far too many",
          body: "one two three four five six seven eight nine ten eleven",
        },
        { ...DEMO_TOUR.steps[1], title: "Pick Your Hollows." },
        { ...DEMO_TOUR.steps[2], route: "/nowhere" },
        { ...DEMO_TOUR.steps[3], route: "/games/$gameId" },
      ],
    } as unknown as TourDescriptor;
    expect(tourProblems([bad, DEMO_TOUR], anchors, pages)).toEqual([
      "tour demo: unknown module billing",
      "tour demo: unknown module payroll",
      "tour demo: unknown rank owner",
      "tour demo: offered on /requests, starts elsewhere",
      "tour demo step 1: title longer than 4 words",
      "tour demo step 1: body longer than 10 words",
      'tour demo step 1: "one two three four five six seven eight nine ten eleven": start it with a capital',
      "tour demo step 2: no period after the title",
      'tour demo step 2: "Pick Your Hollows.": use sentence case (“Your”)',
      "tour demo step 3: /nowhere is not a tour page",
      'tour demo step 4: no data-tour="availability-save" on /games/$gameId in the web source',
      "tour demo: id used twice",
    ]);
  });
});

// A do step's button presses the page's own control. A new one is a decision: it may open
// something, and never answer, choose or save for somebody.
describe("steps that press for somebody", () => {
  it("are these, and each only opens something", () => {
    const pressed = TOURS.flatMap(({ steps }) => steps)
      .filter(({ kind }) => kind === "do")
      .flatMap(({ anchor, narrowAnchor }) => [anchor, narrowAnchor ?? []])
      .flat();
    expect([...new Set(pressed)].sort()).toEqual([
      "gd-step-after",
      "gd-step-lineup",
      "gd-step-roll",
      "grind-done",
      "grind-empty-walk",
      "grind-open-receipt",
      "grind-walk",
      "hollows-availability",
      "office-choose-area",
      "office-ice-posts",
      "office-ice-rinks",
      "office-next-game",
      "office-week-link",
      "player-game-details",
      "player-ice-time",
      "player-register",
      "player-reserve",
      "sessions-schedule",
      "teams-add",
    ]);
  });
});

describe("coach card placement", () => {
  const viewports = [
    [390, 844],
    [820, 1180],
    [1440, 900],
  ] as const;
  const toast = 72;
  it("stays inside the viewport and off the anchor at every width", () => {
    for (const [width, height] of viewports) {
      const area = { left: 0, top: 0, width, height: height - toast };
      for (const anchor of [
        { left: 12, top: 80, width: 160, height: 44 },
        { left: width - 180, top: 80, width: 168, height: 44 },
        { left: 12, top: area.height - 60, width: width - 24, height: 44 },
        { left: 12, top: 200, width: width - 24, height: 300 },
      ]) {
        const card = 180;
        const p = placeCard(area, anchor, card);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.left + p.width).toBeLessThanOrEqual(width);
        expect(p.top).toBeGreaterThanOrEqual(0);
        expect(p.top + card).toBeLessThanOrEqual(area.height);
        const overlaps =
          p.left < anchor.left + anchor.width &&
          anchor.left < p.left + p.width &&
          p.top < anchor.top + anchor.height &&
          anchor.top < p.top + card;
        expect(overlaps, `${width}px ${JSON.stringify(anchor)}`).toBe(false);
      }
    }
  });
  it("keeps the highlighted control reachable when the coach must scroll", () => {
    const area = { left: 0, top: 74, width: 320, height: 349 };
    for (const top of [134, 270]) {
      const anchor = { left: 16, top, width: 288, height: 86 };
      const p = placeCard(area, anchor, 470);
      const end = p.top + (p.maxHeight ?? 470);
      expect(p.top).toBeGreaterThanOrEqual(area.top);
      expect(end).toBeLessThanOrEqual(area.top + area.height);
      expect(p.maxHeight).toBeGreaterThan(72);
      expect(p.top >= anchor.top + anchor.height || end <= anchor.top).toBe(
        true,
      );
    }
  });
  it("fits beside a landscape action above its fixed footer", () => {
    for (const width of [568, 667]) {
      const frame = { left: 0, top: 69, width, height: 133 };
      const control = { left: width - 155, top: 80, width: 130, height: 58 };
      const cue = placeCard(frame, control, 95, 462, { across: true });
      expect(cue.side).toBe("left");
      expect(cue.maxHeight).toBeUndefined();
      expect(cue.left).toBeGreaterThanOrEqual(12);
      expect(cue.left + cue.width + 14).toBeLessThanOrEqual(control.left);
      expect(cue.top + 95).toBeLessThanOrEqual(frame.top + frame.height - 12);
    }
  });
  it("stacks a card beside a wide search field between fixed bars", () => {
    for (const left of [26, 338]) {
      const frame = { left: 0, top: 69, width: 667, height: 202 };
      const field = { left, top: 128, width: 303, height: 58 };
      const cue = placeCard(frame, field, 177, 462, { across: true });
      expect(cue.side).toBe(left === 26 ? "right" : "left");
      expect(cue.maxHeight).toBeUndefined();
      expect(cue.top).toBeGreaterThanOrEqual(frame.top + 12);
      expect(cue.top + 177).toBeLessThanOrEqual(frame.top + frame.height - 12);
      expect(cue.width).toBeGreaterThanOrEqual(300);
      expect(cue.width).toBeLessThan(380);
    }
  });
  it("leaves fields and Save visible beside a desktop form and above a phone sheet", () => {
    const desktop = placeCard(
      { left: 0, top: 0, width: 1440, height: 900 },
      { left: 966, top: 404, width: 226, height: 58 },
      160,
      384,
      { dialog: { left: 944, top: 312, width: 480, height: 330 } },
    );
    expect(desktop.side).toBe("left");
    expect(desktop.left + desktop.width + 14).toBeLessThanOrEqual(944);
    const phone = placeCard(
      { left: 0, top: 0, width: 390, height: 844 },
      { left: 16, top: 530, width: 358, height: 58 },
      160,
      328,
      { dialog: { left: 0, top: 412, width: 390, height: 432 } },
    );
    expect(phone.side).toBe("above");
    expect(phone.top + 160 + 14).toBeLessThanOrEqual(412);
  });
  it("points at the control on both a full-width phone and a desktop", () => {
    const phone = placeCard(
      { left: 0, top: 0, width: 390, height: 772 },
      {
        left: 20,
        top: 100,
        width: 100,
        height: 40,
      },
      160,
    );
    expect(phone).toMatchObject({
      side: "below",
      top: 154,
      left: 12,
      width: 366,
    });
    const desktop = placeCard(
      { left: 0, top: 0, width: 1440, height: 828 },
      {
        left: 1200,
        top: 100,
        width: 200,
        height: 40,
      },
      160,
    );
    expect(desktop.side).toBe("below");
    // It begins with the control, or as near to it as the edge of the page lets it.
    expect(desktop.left + desktop.width).toBe(1428);
    const row = { left: 300, top: 100, width: 700, height: 40 };
    const page = { left: 0, top: 0, width: 1440, height: 828 };
    expect(placeCard(page, row, 160, 400, { rim: 4 })).toMatchObject({
      side: "below",
      left: 296,
      width: 400,
    });
    const strip = { left: 0, top: 0, width: 390, height: 772 };
    expect(placeCard(strip, row, 160, 400, { inset: 0 })).toMatchObject({
      left: 0,
      width: 390,
    });
  });
  it("leaves the name of the part in sight where there is a choice", () => {
    const page = { left: 0, top: 0, width: 1440, height: 828 };
    const row = { left: 300, top: 700, width: 900, height: 60 };
    const heading = { left: 300, top: 560, width: 200, height: 40 };
    expect(placeCard(page, row, 160, 400).side).toBe("above");
    const aside = placeCard(page, { ...row, left: 500, width: 700 }, 160, 400, {
      heading: { ...heading, left: 500 },
    });
    expect(aside.side).toBe("left");
  });
});

let session: TestSession;
beforeEach(async () => {
  session = await signedIn({ id: userId, name: "Member" });
});
function discord(operator = false) {
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (/\/members\/\d+$/.test(path))
      return Response.json({ roles: [], user: { username: "Member" } });
    if (path.endsWith("/roles"))
      return Response.json([
        { id: guildId, permissions: operator ? "32" : "0" },
      ]);
    if (path.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: nextId() });
    throw new Error("Unexpected network request");
  });
}
const url = `https://sharpen.example/api/tours?guild=${guildId}`;
async function save(body: Record<string, unknown>, headers: HeadersInit = {}) {
  return SELF.fetch(url, {
    method: "POST",
    headers: {
      Cookie: session.cookie,
      Origin: "https://sharpen.example",
      "Content-Type": "application/json",
      "X-CSRF-Token": session.csrf,
      ...headers,
    },
    body: JSON.stringify({
      requestId: crypto.randomUUID(),
      tour: DEMO_TOUR.id,
      status: "started",
      step: 0,
      version: 1,
      ...body,
    }),
  });
}
const rows = () =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{ discord_id: string; status: string; version: number }>(
        "SELECT discord_id, status, version FROM tour_progress",
      )
      .toArray(),
  );

describe("/api/tours", () => {
  it("reads only the caller's own progress, with the CSRF token", async () => {
    discord(true);
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "INSERT INTO tour_progress (discord_id, tour_id, status, step, version, updated_at) VALUES (?, 'demo', 'done', 3, 1, 1)",
        nextId(),
      ),
    );
    const response = await SELF.fetch(url, {
      headers: { Cookie: session.cookie },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      progress: {},
      news: {},
      ranks: expect.any(Array),
      available: expect.arrayContaining(["sharpening-manage"]),
      csrf: session.csrf,
    });
    expect((await save({})).status).toBe(200);
    const again = await SELF.fetch(url, {
      headers: { Cookie: session.cookie },
    });
    expect(await again.json()).toMatchObject({
      progress: { demo: { status: "started", step: 0, version: 1 } },
    });
  });
  it("refuses a request without a session or CSRF token, or for another person", async () => {
    discord(true);
    expect((await SELF.fetch(url)).status).toBe(401);
    expect((await save({}, { "X-CSRF-Token": "wrong" })).status).toBe(403);
    const other = await save({ discordId: nextId() });
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({
      error: "You can change only your own tours.",
    });
    expect(await rows()).toEqual([]);
    expect((await save({ discordId: userId })).status).toBe(200);
    expect(await rows()).toEqual([
      { discord_id: userId, status: "started", version: 1 },
    ]);
  });
  it("refuses the Game Day tour to a member of no team, and to someone outside the server", async () => {
    expectLogs("request_failed:input");
    discord();
    const read = await SELF.fetch(url, {
      headers: { Cookie: session.cookie },
    });
    expect((await read.json()) as { available: string[] }).toMatchObject({
      available: [],
    });
    const write = await save({ tour: "gameday-captain" });
    expect(write.status).toBe(400);
    expect(await write.json()).toEqual({
      error: "Captains and Alternates only.",
    });
    expect(await rows()).toEqual([]);
    // Someone the server does not know gets neither the read nor the write.
    outbound.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    const guest = await signedIn({ id: nextId(), name: "Member" });
    const stranger = await SELF.fetch(url, {
      headers: { Cookie: guest.cookie },
    });
    expect(stranger.ok).toBe(false);
    const posted = await save(
      { tour: "gameday-captain" },
      { Cookie: guest.cookie, "X-CSRF-Token": guest.csrf },
    );
    expect(posted.ok).toBe(false);
    expect(await rows()).toEqual([]);
  });
  it("does not expose staff data or accept a staff tour on a member surface", async () => {
    expectLogs("request_failed:input");
    discord();
    const response = await SELF.fetch(`${url}&surface=dashboard`, {
      headers: { Cookie: session.cookie },
    });
    expect(await response.json()).toEqual({
      news: {},
      ranks: ["member"],
      progress: {},
      available: [],
      csrf: session.csrf,
    });
    for (const surface of [undefined, "dashboard", "player", "sharpening"]) {
      expect((await save({ tour: "sharpening-manage", surface })).status).toBe(
        400,
      );
      expect((await save({ surface })).status).toBe(400);
    }
    expect(await rows()).toEqual([]);
  });
  it("refuses an unknown tour or a step out of range", async () => {
    expectLogs("request_failed:input");
    discord(true);
    const unknown = await save({ tour: "nowhere" });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      error: "That tour isn’t available.",
    });
    expect((await save({ step: DEMO_TOUR.steps.length })).status).toBe(400);
    expect(await rows()).toEqual([]);
  });
  it("is idempotent under duplicate and concurrent delivery", async () => {
    discord(true);
    const requestId = crypto.randomUUID();
    const first = await save({ requestId, status: "done", step: 3 });
    const replays = await Promise.all(
      [1, 2, 3].map(() => save({ requestId, status: "done", step: 3 })),
    );
    const body = await first.json();
    for (const replay of replays) expect(await replay.json()).toEqual(body);
    expect(await rows()).toEqual([
      { discord_id: userId, status: "done", version: 1 },
    ]);
  });
  it("never downgrades, and a version bump starts afresh", async () => {
    discord(true);
    await save({ status: "done", step: 3 });
    const stale = await save({ status: "started", step: 0 });
    expect(await stale.json()).toMatchObject({
      tour: "demo",
      progress: { status: "done", step: 3, version: 1 },
    });
    await save({ status: "dismissed", step: 1 });
    expect(await rows()).toEqual([
      { discord_id: userId, status: "done", version: 1 },
    ]);
    // A version the tour has not reached comes from a forged or broken client.
    expectLogs("request_failed:input");
    const ahead = await save({ status: "started", step: 0, version: 2 });
    expect(ahead.status).toBe(400);
    expect(await ahead.json()).toEqual({ error: "This page is out of date." });
    expect(await rows()).toEqual([
      { discord_id: userId, status: "done", version: 1 },
    ]);
  });
  it("a version bump starts afresh and an older tab cannot undo it", async () => {
    const v2 = { ...DEMO_TOUR, version: 2 };
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      const write = (payload: Record<string, unknown>) =>
        writeTourProgress(sql, userId, { tour: "demo", ...payload }, 1, [v2]);
      write({ status: "done", step: 3, version: 1 });
      expect(
        write({ status: "started", step: 1, version: 2 }).progress,
      ).toMatchObject({
        status: "started",
        version: 2,
      });
      // An older tab finishing version 1 does not undo the bump; its step is kept in range.
      expect(
        write({ status: "done", step: 9, version: 1 }).progress,
      ).toMatchObject({
        status: "started",
        step: 1,
        version: 2,
      });
      expect(() => write({ status: "done", step: 0, version: 3 })).toThrow(
        "This page is out of date.",
      );
    });
  });
  it("a late repeat never moves a started tour back a step", async () => {
    discord(true);
    await save({ status: "started", step: 3 });
    const late = await save({ status: "started", step: 1 });
    expect(await late.json()).toMatchObject({
      progress: { status: "started", step: 3 },
    });
  });
  it("a replayed request never moves progress back", async () => {
    discord(true);
    const requestId = crypto.randomUUID();
    await save({ requestId, status: "started", step: 1 });
    await save({ status: "done", step: 5 });
    const replay = await save({ requestId, status: "started", step: 1 });
    expect(await replay.json()).toMatchObject({
      progress: { status: "done" },
    });
    expect(await rows()).toEqual([
      { discord_id: userId, status: "done", version: 1 },
    ]);
  });
  it("offers each person the tours of their rank whose modules are on", async () => {
    const [operatorRole, managerRole, captainRole, alternateRole] = [
      nextId(),
      nextId(),
      nextId(),
      nextId(),
    ];
    await workshop().bootstrap(guildId);
    await runInDurableObject(workshop(), (_, state) => {
      const stored = state.storage.kv.get<object>("settings") ?? {};
      state.storage.kv.put("settings", {
        ...stored,
        operatorRoleId: operatorRole,
        managerRoleIds: [managerRole],
        captainRoleId: captainRole,
        alternateRoleId: alternateRole,
      });
    });
    const fixture = (
      id: string,
      module: TourDescriptor["module"],
      ranks: TourDescriptor["ranks"],
    ): TourDescriptor => ({ ...DEMO_TOUR, id, module, ranks });
    const fixtures = [
      fixture("admin", "sharpening", ["administrator"]),
      fixture("manage", "sharpening", ["manager"]),
      fixture("sharpen", "sharpening", ["sharpener"]),
      fixture("captain", "team", ["captain", "alternate"]),
    ];
    const person = (roles: string[], permissions = "0"): Actor => ({
      id: nextId(),
      name: "Member",
      roles,
      permissions,
    });
    const offered = (actor: Actor) =>
      runInDurableObject(
        workshop(),
        async (instance) => (await instance.tours(actor, fixtures)).available,
      );
    // Administrators also manage and sharpen; a Manager role is not a Sharpener's.
    expect(await offered(person([], "32"))).toEqual([
      "admin",
      "manage",
      "sharpen",
    ]);
    expect(await offered(person([managerRole]))).toEqual(["manage"]);
    expect(await offered(person([operatorRole]))).toEqual(["sharpen"]);
    // A broken Teams module counts as off: its tours are not offered.
    expect(await offered(person([alternateRole]))).toEqual(
      brokenMode ? [] : ["captain"],
    );
    expect(await offered(person([]))).toEqual([]);
    await runInDurableObject(workshop(), (_, state) =>
      turnTeamsOff(state.storage),
    );
    expect(await offered(person([captainRole]))).toEqual([]);
    expect(await offered(person([], "32"))).toEqual([
      "admin",
      "manage",
      "sharpen",
    ]);
    const off = { on: false, at: 0, by: "test" };
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: off,
        sharpening: off,
        "stick-puck": off,
      }),
    );
    fixtures.push(fixture("access", "server", ["administrator"]));
    expect(await offered(person([], "32"))).toEqual(["access"]);
    expect(await offered(person([managerRole]))).toEqual([]);
    expect(await offered(person([]))).toEqual([]);
  });
});

describe("the files a tour page lists", () => {
  it("are all there", () => {
    const here = new Set(
      Object.keys(
        import.meta.glob("../web/**/*.tsx", {
          eager: true,
          query: "?raw",
          import: "default",
        }),
      ).map((path) => path.replace("../web/", "")),
    );
    const listed = [...Object.values(TOUR_PAGES).flat(), ...TOUR_SHELL];
    expect(listed.filter((file) => !here.has(file))).toEqual([]);
  });
});

describe("what is new", () => {
  const read = async (cookie: string) =>
    (await SELF.fetch(url, { headers: { Cookie: cookie } })).json() as Promise<{
      news: Record<string, { status: string; version: number }>;
      progress: Record<string, unknown>;
    }>;
  const gotIt = (version: number) =>
    save({ tour: "news-stride", status: "done", version });

  it("is put away once for every client, and an older one cannot bring it back", async () => {
    discord();
    expect((await read(session.cookie)).news).toEqual({});
    expect((await gotIt(1)).status).toBe(200);
    const other = await signedIn({ id: userId, name: "Member" });
    const there = await read(other.cookie);
    expect(there.news).toMatchObject({
      "news-stride": { status: "done", version: 1 },
    });
    expect(there.progress).toEqual({});
    // A newer number put away elsewhere outlasts a client still on the older one.
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "UPDATE tour_progress SET version = 2 WHERE tour_id = 'news-stride'",
      ),
    );
    expect((await gotIt(1)).status).toBe(200);
    expect((await read(other.cookie)).news["news-stride"]?.version).toBe(2);
  });

  it("gives no tour and no role to somebody who puts another app's news away", async () => {
    discord();
    const grind = async () => {
      const answer = await SELF.fetch(`${url}&surface=sharpening`, {
        headers: { Cookie: session.cookie },
      });
      const {
        news,
        csrf: _,
        ...rest
      } = (await answer.json()) as {
        news: object;
        csrf: string;
      } & Record<string, unknown>;
      return { news, rest };
    };
    const before = await grind();
    expect(before.rest.ranks).not.toContain("sharpener");
    expect(
      (await save({ tour: "news-grind", status: "done", version: 1 })).status,
    ).toBe(200);
    const after = await grind();
    expect(after.news).toMatchObject({ "news-grind": { status: "done" } });
    expect(after.rest).toEqual(before.rest);
  });

  it("shows again for a newer number only", () => {
    expect(newsDue("stride")).toBe(true);
    expect(newsDue("stride", { version: 0 })).toBe(true);
    expect(newsDue("stride", { version: 1 })).toBe(false);
  });

  it("keeps Hone+ and rank rows from those who cannot use them", () => {
    const names = (plus: boolean, ranks: Parameters<typeof newsFor>[2]) =>
      newsFor("rally", plus, ranks).map(({ name }) => name);
    expect(names(true, ["captain"])).toEqual([
      "Name an Alternate",
      "Send a clip",
    ]);
    expect(names(false, ["captain"])).toEqual(["Name an Alternate"]);
    expect(names(true, ["alternate"])).toEqual(["Send a clip"]);
    expect(names(true, ["member"])).toEqual([]);
  });
});

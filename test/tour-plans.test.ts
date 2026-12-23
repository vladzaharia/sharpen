import { describe, expect, it } from "vitest";
import type { TourDescriptor, TourProgress } from "../src/core/tours";
import { IDLE, type TourAction, tourReducer } from "../web/tour/machine";
import { placeCard, shortOf } from "../web/tour/place";
import {
  canEnter,
  matches,
  offerFor,
  planTour,
  replaced,
} from "../web/tour/plan";

const job: TourDescriptor = {
  id: "past",
  module: "sharpening",
  ranks: ["scheduler"],
  version: 2,
  where: "/sessions",
  steps: [
    {
      route: "/sessions",
      search: { view: "past" },
      anchor: "history",
      title: "History",
      kind: "point",
    },
    {
      route: "/sessions",
      anchor: "sessions-schedule",
      title: "Schedule",
      kind: "do",
    },
    {
      route: "/sessions",
      anchor: "date",
      title: "Date",
      kind: "point",
      within: "dialog",
    },
    {
      route: "/events/$eventId",
      anchor: "event",
      title: "Details",
      kind: "point",
    },
  ],
};
const history = { pathname: "/sessions", search: { view: "past", month: "1" } };
const home = { pathname: "/dashboard", search: {} };
const visible = new Set(["history", "sessions-schedule"]);
const any = () => true;
const progress: TourProgress = {
  status: "started",
  step: 2,
  version: 2,
  updatedAt: 1,
};

describe("a tour for the task at hand", () => {
  it("opens a fixed page in the chooser but waits for its right view before inviting", () => {
    expect(canEnter(job, home, new Set())).toBe(true);
    expect(offerFor([job], {}, [job], {}, home, visible)).toBeUndefined();
    const reports = { ...history, search: { view: "reports" } };
    expect(offerFor([job], {}, [job], {}, reports, visible)).toBeUndefined();
    expect(offerFor([job], {}, [job], {}, history, new Set())).toBeUndefined();
    expect(offerFor([job], {}, [job], {}, history, visible)?.at).toBe(0);
  });
  it("keeps a selected record's pane or dialog local and manual", () => {
    for (const within of ["dialog", "pane"] as const) {
      const current: TourDescriptor = {
        ...job,
        steps: [
          {
            route: "/sessions",
            title: "Pair",
            anchor: "pair",
            kind: "point",
            within,
          },
        ],
      };
      const selected = new Set(["pair"]);
      expect(canEnter(current, home, selected)).toBe(false);
      expect(canEnter(current, history, new Set())).toBe(false);
      expect(canEnter(current, history, selected)).toBe(true);
      expect(
        offerFor([current], {}, [current], {}, history, selected),
      ).toBeUndefined();
    }
  });
  it("never substitutes a different record when the selected event is gone", () => {
    const event = planTour(job, { steps: ["event"] }, any, true);
    expect(canEnter(event, home, visible)).toBe(false);
    const detail = { pathname: "/events/123", search: {} };
    const first = event.steps[0];
    expect(first && matches(first, detail)).toBe(true);
    expect(canEnter(event, detail, new Set())).toBe(false);
    expect(canEnter(event, detail, new Set(["event"]))).toBe(true);
    expect(
      planTour(job, { steps: ["event"] }, () => false, true).steps,
    ).toEqual([]);
  });
  it("filters unreachable steps and maps progress back to a visible opener", () => {
    const limited = planTour(
      job,
      { steps: ["history", "sessions-schedule", "date"] },
      any,
      true,
    );
    expect(
      offerFor([limited], {}, [job], { past: progress }, history, visible),
    ).toEqual({ tour: limited, at: 1, resume: true });
    const changed = planTour(
      job,
      { steps: ["history", "sessions-schedule"] },
      any,
      false,
    );
    expect(changed.steps).toEqual([job.steps[0]]);
    expect(
      offerFor([changed], {}, [job], { past: progress }, history, visible)?.at,
    ).toBe(0);
    expect(planTour(job, { steps: [] }, any, true).steps).toEqual([]);
  });
  it("prefers a started task and keeps explicit replays after suppression or completion", () => {
    const first = { ...job, id: "other" };
    expect(
      offerFor(
        [first, job],
        {},
        [first, job],
        { past: progress },
        history,
        visible,
      )?.tour.id,
    ).toBe(job.id);
    expect(
      offerFor([job], { past: { offer: false } }, [job], {}, history, visible),
    ).toBeUndefined();
    for (const status of ["dismissed", "done"] as const)
      expect(
        offerFor(
          [job],
          {},
          [job],
          { past: { ...progress, status } },
          history,
          visible,
        ),
      ).toBeUndefined();
    expect(canEnter(job, history, visible)).toBe(true);
  });
  it("accepts a deliberate one-step completion but never skips a missing required control", () => {
    const run = (...actions: TourAction[]) => actions.reduce(tourReducer, IDLE);
    const single = planTour(job, { steps: ["history"] }, any, true);
    expect(
      run({ type: "start", tour: single }, { type: "found" }, { type: "next" })
        .outcome,
    ).toBe("done");
    expect(
      run(
        { type: "start", tour: job },
        { type: "found" },
        { type: "next" },
        { type: "missing" },
      ).outcome,
    ).toBe("quiet");
  });
});

describe("a running tour whose page no longer holds its work", () => {
  const covered = { began: "pair", now: "bench", offered: true };
  const still = { resting: false, loading: false };
  it("survives the moment in which its next place mounts", () => {
    expect(replaced({ ...covered, ...still, loading: true })).toBe(false);
    expect(
      replaced({ ...covered, ...still, offered: false, loading: true }),
    ).toBe(false);
  });
  it("waits while its work is covered", () => {
    expect(replaced({ ...covered, ...still, resting: true })).toBe(false);
  });
  it("ends once the settled page holds other work or none", () => {
    expect(replaced({ ...covered, ...still })).toBe(true);
    expect(
      replaced({ ...covered, ...still, now: "pair", offered: false }),
    ).toBe(true);
  });
  it("goes on for the same work", () => {
    expect(replaced({ ...covered, ...still, now: "pair" })).toBe(false);
  });
});

describe("a card limited above its target", () => {
  const screen = { left: 0, top: 0, width: 320, height: 568 };
  const target = { left: 12, top: 198, width: 296, height: 322 };

  it("asks the target to start as much lower as its words are short", () => {
    const placed = placeCard(screen, target, 197);
    expect(shortOf(placed, target, 197)).toBe(197 - 172);
  });

  it("asks for nothing when the card fits", () => {
    const low = { ...target, top: 300 };
    expect(shortOf(placeCard(screen, low, 197), low, 197)).toBe(0);
  });
});

describe("a target scrolled out of the room", () => {
  const area = { left: 0, top: 0, width: 320, height: 299 };
  const inside = (anchorTop: number) => {
    const placed = placeCard(
      area,
      { left: 16, top: anchorTop, width: 288, height: 52 },
      181,
    );
    return [placed.top >= area.top, placed.top + 181 <= area.height];
  };
  it("keeps the card on screen when the target is below it", () => {
    expect(inside(438)).toEqual([true, true]);
  });
  it("keeps the card on screen when the target is above it", () => {
    expect(inside(-200)).toEqual([true, true]);
  });
});

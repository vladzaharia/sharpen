import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { studyCards } from "../../../../src/team/coaching/learning-options";
import { spacingReview } from "../../../../src/team/coaching/position-review";
import {
  comparePlays,
  teamExamples,
  teamStory,
} from "../../../../src/team/coaching/scrimmage-review";
import {
  type Scrimmage,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import { skatingReview } from "../../../../src/team/coaching/skating-review";
import { stepList } from "../../../../src/team/coaching/steps";
import type { Finding } from "../../../../src/team/coaching/topics";
import { filmDrill, filmPlan } from "../../../../src/team/film-plan";
import { PaneContext } from "../../../shell/frame";
import { playerReads, readOf, teamReads } from "../date/skating";
import { positionMoments, teamMoments } from "../observations";
import { reviewedRoute } from "../replay/route-open";
import { ReviewSurface } from "../review";
import type { ReviewProps } from "../review/model";
import { skatingVisit } from "../skating";
import { Learn } from "./index";
import type { Props } from "./types";

// What stands beside the page is read in its place.
vi.mock("../../../shell/side", async (real) => ({
  ...(await real<typeof import("../../../shell/side")>()),
  Touches: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./step.css?url", () => ({ default: "/step.css" }));
vi.mock("../focus/focus.css?url", () => ({ default: "/focus.css" }));
vi.mock("./coaching.css?url", () => ({ default: "/coaching.css" }));
vi.mock("../../../shell/stage", async (actual) => ({
  ...(await actual<typeof import("../../../shell/stage")>()),
  useTop: vi.fn(),
}));
vi.mock("../replay/rink.css?url", () => ({ default: "/rink.css" }));
vi.mock("../../../shell/side.css?url", () => ({ default: "/side.css" }));
vi.mock("../prep.css?url", () => ({ default: "/prep.css" }));
vi.mock("../prep-mine.css?url", () => ({ default: "/prep-mine.css" }));
vi.mock("../team-lesson.css?url", () => ({ default: "/team-lesson.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("../replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("../../../shell/back", () => ({
  PageBack: ({ disabled }: { disabled?: boolean }) => (
    <button type="button" disabled={disabled}>
      Back
    </button>
  ),
}));

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});

const self = { id: "me", name: "Skater", number: "18" };
function scrimmage(day: number, myNumber?: number): Scrimmage {
  const startsAt = Date.UTC(2030, 0, day, 17) / 1000;
  return {
    date: `2030-01-${String(day).padStart(2, "0")}`,
    startsAt,
    endsAt: startsAt + 720,
    rink: "Rink",
    opponent: "Visitors",
    offensive: 0,
    goals: [{ at: 120, forTeam: true }],
    study: { plays: 7, highlights: 6 },
    myNumber,
    skaters: [
      {
        number: 0,
        role: "skater",
        url: "",
        seconds: 80,
        shifts: 2,
        longest: 50,
        goalsFor: 0,
        goalsAgainst: 0,
        partners: [],
        shiftStarts: [5, 400],
        shiftSeconds: [30, 50],
      },
    ],
  };
}

function cards(session: Scrimmage, staff = false) {
  const source = scrimmageKey(session.date);
  return studyCards(
    {
      source,
      game: source,
      title: "Scrimmage",
      startsAt: session.startsAt,
      session,
      edition: 1,
      plays: [
        {
          index: 0,
          step: 1,
          start: 2,
          end: 21,
          at: 12.95,
          title: `Outlet on ${session.date}`,
          cue: "Look inside first.",
          rep: "Pass low if the lane is clear.",
          drill: 1,
          count: 2,
        },
      ],
      highlights: [],
    },
    staff,
  );
}

function recap(s: Scrimmage) {
  const row = s.skaters[0];
  if (!row) throw Error("Missing skater");
  const review = {
    ...row,
    kind: "scrimmage",
    title: "Scrimmage",
    gameId: scrimmageKey(s.date),
    startsAt: s.startsAt,
    personId: self.id,
    name: self.name,
  };
  const plan = filmPlan([review]);
  return { ...review, plan, drill: filmDrill(plan), official: null };
}

function props(sessions: Scrimmage[], staff = false): Props {
  return {
    page: "findings",
    filters: {},
    busy: false,
    staff,
    go: vi.fn(),
    jump: vi.fn(),
    onBack: vi.fn(),
    examples: vi.fn(),
    change: vi.fn(),
    send: vi.fn(),
    data: {
      team: "t",
      guildId: "g",
      csrf: "",
      name: "Home",
      hone: true,
      plus: true,
      now: 1900000000,
      last: null,
      next: null,
      practice: {
        revision: 0,
        plan: null,
        self,
        roster: [self],
        favorites: [],
        priorities: [],
        log: [],
        shared: [],
      },
      scrimmages: { sessions },
      learning: { cards: sessions.flatMap((s) => cards(s, staff)) },
    },
  };
}

vi.mock("./learn.css?url", () => ({ default: "/learn.css" }));
vi.mock("../practice/practice.css?url", () => ({ default: "/practice.css" }));
vi.mock("../review/review.css?url", () => ({ default: "/review.css" }));
vi.mock("../film/still", async (original) => ({
  ...(await original<object>()),
  FilmStill: () => null,
}));
vi.mock("../review/frame.css?url", () => ({ default: "/frame.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../../../shell/side.css?url", () => ({ default: "/side.css" }));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));

function html(p: Props, start: "review" | "team" = "review") {
  const review = (target: Pick<ReviewProps, "data" | "reports">) => (
    <ReviewSurface
      {...target}
      start={start}
      busy={p.busy}
      staff={p.staff}
      onBack={p.onBack}
      openVisit={vi.fn()}
      practice={vi.fn()}
      clip={vi.fn()}
      dispute={vi.fn()}
    />
  );
  return renderToStaticMarkup(
    <PaneContext value={{ pane: null, quiet: null }}>
      <QueryClientProvider client={new QueryClient()}>
        {start === "team" ? (
          review({ data: p.data })
        ) : (
          <Learn {...p} review={review} />
        )}
      </QueryClientProvider>
    </PaneContext>,
  );
}

/** What is read, without the markup between the words. */
const words = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

// What a page reads as, whatever element each line of a poster stands in.
const read = (markup: string) =>
  markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Findings and coaching from team film", () => {
  it("opens a first open ice match without requiring a separate reviewed game or counting the match as a decision", () => {
    const p = props([]);
    const drop = {
      id: "replay",
      sessionId: "b".repeat(32),
      kind: "scrimmage" as const,
      startsAt: 1800000000,
      seconds: 3600,
      opponent: "Drop-in",
      game: "day",
    };
    p.data.replays = [{ ...drop, myNumber: 0, myColor: 9 }];
    const only = html(p);
    expect(only).toContain(">Reviews</h1>");
    expect(only).toContain("My open ice");
    expect(only).toContain("#0, blue");
    expect(only).toContain("Team film");
    expect(only).not.toContain('aria-label="Overall review"');
    expect(html({ ...p, staff: true })).not.toContain("My open ice");
    expect(html({ ...p, detail: "goalie" })).not.toContain("My open ice");
    p.data.replays = [{ ...drop, going: true }];
    expect(html(p)).toContain("My open ice");
    p.data.replays = [{ ...drop, myNumber: 0 }];
    expect(html(p)).not.toContain("My open ice");
    p.filters = { subject: "recordings" };
    p.data.replays = [drop];
    expect(html(p)).toContain(">Team film</h1>");
  });

  it("relates a score change to the nearest team read while keeping the skater on their own shift", () => {
    const session = scrimmage(13, 0);
    session.goals = [
      { at: 124, forTeam: true, onIce: [8, 0] },
      { at: 72, forTeam: false },
      { at: 15, forTeam: true },
      { at: 190, forTeam: true },
    ];
    const p = props([session]);
    p.filters = { subject: "recordings" };
    const [card] = cards(session);
    expect.assert(card);
    const scene = {
      focus: "Wall support",
      read: "The defender takes the boards.",
      limit: "The puck leaves the frame.",
    };
    const create = (at: number) => ({
      ...card,
      id: String(at),
      scene,
      samples: card.samples.map((s) => ({
        ...s,
        jump: {
          kind: "replay" as const,
          id: s.game,
          at,
          play: 0,
          step: 1,
          start: at - 6,
        },
      })),
    });
    const guide = {
      cards: [create(119), create(125), create(12.95), create(35)],
    };
    const team = teamExamples(session, guide);
    expect(team.story).toMatchObject({ score: "3–1", at: 124 });
    expect(team.story.text).toContain("tied it 1–1 at 1:12");
    expect(team.story.text).toContain("last 2 goals");
    expect(team.story.text).not.toContain("#0");
    expect(team.lead?.jump.at).toBe(125);
    const mine = teamExamples(session, guide, 0);
    expect(mine.during.map((i) => i.jump.at)).toEqual([12.95]);
    expect(mine.lead?.shift).toBe(1);
    expect(guide.cards[0]?.samples[0]?.shift).toBe(1);
    expect(teamExamples(scrimmage(20), guide).items).toEqual([]);
    expect(
      teamExamples({ ...session, startsAt: session.startsAt + 1 }, guide).items,
    ).toEqual([]);
    p.data.learning = guide;
    expect(html(p)).toContain("Watch 2:05");
    session.goals = [];
    expect(teamStory(session)).toEqual({
      score: "0–0",
      text: "No goals were recorded.",
    });
    session.goals.push({ at: 30, forTeam: false });
    expect(teamStory(session).text).toBe(
      "Visitors scored the only goal at 0:30.",
    );
    session.goals.push({ at: 690, forTeam: true });
    expect(teamStory(session).text).toContain(
      "tied it 1–1 at 11:30 with 0:30 left.",
    );
    session.goals.push({ at: 710, forTeam: false });
    expect(teamStory(session).text).toContain(
      "Visitors took the lead at 11:50",
    );
  });

  it("keeps an on-shift team note separate from a dated pair of paths, even without lesson cards", () => {
    const s = scrimmage(13, 0),
      older = scrimmage(6, 0);
    for (const day of [s, older]) {
      day.myColor = 14;
      day.observations = [
        { kind: "slot", at: 7, read: "An opponent stays near the crease." },
        {
          kind: "draw",
          at: 35,
          read: "Two skaters turn away from the circle.",
        },
      ];
      day.positions = [
        {
          kind: "wall",
          number: 0,
          color: 14,
          shift: 1,
          at: 12,
          end: 13.2,
          line: Array.from({ length: 7 }, (_, i) => [200 + 12 * i, 310]),
          peer: Array.from({ length: 7 }, (_, i) => [240 + 10 * i, 260]),
        },
      ];
    }
    const p = props([s, older]);
    p.visit = vi.fn();
    p.data.learning = { cards: [] };
    const rows = [recap(s), recap(older)];
    p.data.reviews = rows;
    const report = spacingReview(p, [...rows, recap(s)]);
    expect(report?.patterns).toHaveLength(1);
    expect(report?.lead.summary).toContain("2 shifts across 2 scrimmages");
    const moments = positionMoments(report);
    expect(moments).toHaveLength(2);
    const example = moments[1];
    expect.assert(example);
    const { detail, at, bookmark } = example.visit;
    expect(example.visit).toMatchObject({
      game: older.date,
      detail: "0",
      at: 12,
      playerView: true,
    });
    expect(
      reviewedRoute(older, detail, bookmark, at ?? -1, 0, {
        start: 5,
        end: 35,
      }),
    ).toBe(older.positions?.[0]);
    expect(
      reviewedRoute(s, detail, bookmark, at ?? -1, 0, { start: 5, end: 35 }),
    ).toBeUndefined();
    expect(teamMoments(s, 0)).toHaveLength(1);
    expect(teamMoments(s)[0]?.visit).toEqual({
      page: "scrimmages",
      game: s.date,
      at: 7,
    });
    expect(html(p)).toContain("Your positioning");
    p.filters = { subject: "personal", game: scrimmageKey(older.date) };
    const dated = html(p);
    // The page of a date reads the paths, one second at a time.
    expect(dated).not.toMatch(/Your positioning|across 2 scrimmages/);
    expect(dated).toContain("An opponent stays near the crease.");
    const reads = playerReads({ data: p.data, staff: false }, recap(older));
    expect(reads.map((r) => [r.title, r.shift, r.at])).toEqual([
      ["Pressure at the boards", 1, 12],
    ]);
    expect(teamReads(older).map((r) => r.at)).toEqual([7, 35]);
    const spacing = reads[0]?.id;
    expect(readOf(reads, { spacing })).toBe(reads[0]);
    expect(readOf(reads, { spacing: "gone" })).toBe(reads[0]);
    p.page = "coaching";
    const practice = html(p);
    expect(practice).toContain("#0 and opponent");
    expect(practice).toContain("Watch 0:12");
    expect(practice).toContain("OnIce, ");
    expect(practice).toContain("TrainAway, ");
    s.myColor = 11;
    older.myNumber = undefined;
    expect(spacingReview(p, rows)).toBeUndefined();
    expect(html(p)).not.toMatch(/Pressure at the boards|#0 and opponent/);
    const captain = props([s], true);
    captain.data.reviews = [recap(s)];
    expect(spacingReview(captain, rows)).toBeUndefined();
    s.links = [
      { personId: self.id, number: 0, sweater: { colors: [14], color: 14 } },
    ];
    expect(spacingReview(captain, rows)?.lead.summary).toContain(
      "The skater met",
    );
    expect.assert(s.skaters[0]);
    s.skaters[0].shiftSeconds = [8, 50];
    expect(spacingReview(captain, rows)).toBeUndefined();
    s.skaters[0].shiftSeconds = [30, 50];
    expect.assert(s.links[0]);
    s.links[0].withheld = true;
    expect(spacingReview(captain, rows)).toBeUndefined();
    delete s.links[0].withheld;
    captain.data.plus = false;
    expect(spacingReview(captain, rows)).toBeUndefined();
  });

  it("leads to the skill plan when every step is done", () => {
    const p = props([]);
    p.page = "coaching";
    p.data.practice.steps = Object.fromEntries(
      stepList.steps.map((step) => [step.id, 1]),
    );
    expect(words(html(p))).toContain("Skill plan");
  });

  it("switches the team coaching date without carrying the previous observation, colors, or practice choice", () => {
    const a = scrimmage(6),
      b = scrimmage(13);
    a.observations = [
      { kind: "draw", at: 5, read: "The wingers turn toward the centre." },
    ];
    b.observations = [
      { kind: "race", at: 10, read: "Opponents skate through the middle." },
    ];
    const p = props([b, a], true);
    p.visit = vi.fn();
    p.page = "coaching";
    p.filters = {
      subject: "recordings",
      game: scrimmageKey(a.date),
      spacing: teamMoments(b)[0]?.id,
    };
    const screen = html(p);
    expect(screen).toContain("The wingers turn");
    expect(screen).not.toMatch(/, Visitors</);
    b.opponent = "Wings";
    expect(html(p)).toMatch(/, Wings</);
    expect(screen).toContain("Watch 0:05");
    expect(screen).toContain("Three-stride launch");
    expect(screen).not.toMatch(
      /Opponents skate|TrainAway|Matching speed|Your positioning/,
    );
    p.filters.game = "missing";
    expect(words(html(p))).toContain("Film not found");
  });

  it("compares authored plays once per date, only for the same focus and drill", () => {
    const a = scrimmage(6),
      b = scrimmage(13),
      c = scrimmage(20);
    const p = props([a, b, c]);
    p.filters = { subject: "recordings" };
    const guide = p.data.learning;
    expect.assert(guide);
    for (const card of guide.cards)
      card.scene = {
        focus: "Entry timing",
        read: "The puck stays wide.",
        limit: "No pass is visible.",
      };
    const [one, two, three] = guide.cards;
    expect.assert(one && two && three);
    three.lesson = { ...three.lesson, ice: { ...three.lesson.ice, i: 2 } };
    guide.cards.push({ ...one, id: "duplicate" });
    const review = comparePlays([a, b, c], guide);
    expect(review?.matches.map((x) => x.session.date)).toEqual([
      b.date,
      a.date,
    ]);
    expect(html(p)).toContain("Compare Entry timing");
    expect.assert(two.scene);
    two.scene.focus = "First strides";
    expect(comparePlays([a, b, c], guide)).toBeUndefined();
  });

  it("follows a confirmed change of jersey, counts a shift once and clears readings on a dispute", () => {
    const a = scrimmage(6, 0),
      b = scrimmage(13, 85);
    const jersey = b.skaters[0];
    expect.assert(jersey);
    jersey.number = 85;
    for (const s of [a, b]) {
      s.myColor = 14;
      const move = {
        number: s.myNumber ?? 0,
        color: 14,
        shift: 1,
        move: "inside" as const,
        at: 7,
        end: 10,
        line: [
          [100, 340],
          [150, 110],
        ] as [number, number][],
      };
      s.routes = [
        move,
        { ...move },
        { ...move, color: 9 },
        { ...move, end: 35, move: "through" },
        { ...move, shift: 2, at: 402, end: 406 },
      ];
    }
    const p = props([b, a]);
    const rows = [recap(b), recap(a)];
    p.data.reviews = rows;
    const result = skatingReview(p, [...rows, recap(a)]);
    expect(result?.matches.map((x) => x.route.number)).toEqual([85, 85, 0, 0]);
    expect(result?.summary).toContain("4 shifts across 2 scrimmages");
    expect(result?.summary).toContain("both shifts");
    expect.assert(result);
    for (const example of result.matches) {
      const { session, route } = example;
      const { detail, bookmark, at, playerView } = skatingVisit(example);
      expect(playerView).toBe(true);
      expect.assert(at !== undefined);
      const scope =
        route.shift === 1 ? { start: 5, end: 35 } : { start: 400, end: 450 };
      expect(
        reviewedRoute(session, detail, bookmark, at, route.shift - 1, scope),
      ).toBe(route);
    }
    expect(html(p)).toContain("Compare shifts");
    b.myNumber = undefined;
    expect(skatingReview(p, rows)?.matches).toHaveLength(2);
    a.myColor = 9;
    expect(skatingReview(p, rows)?.matches).toHaveLength(1);
    a.myColor = undefined;
    expect(skatingReview(p, rows)).toBeUndefined();
    const staff = props([b, a], true);
    b.links = [
      { number: 85, personId: self.id, sweater: { colors: [14], color: 14 } },
    ];
    expect(skatingReview(staff, rows)?.matches).toHaveLength(2);
    expect.assert(b.links[0]);
    b.links[0].withheld = true;
    expect(skatingReview(staff, rows)).toBeUndefined();
  });

  it.each([false, true])(
    "lists complete chapters, scores and available replays without a review (staff %s)",
    (staff) => {
      const p = props(
        [1, 2, 3, 4, 5, 6].map((day) => scrimmage(day)),
        staff,
      );
      if (!staff) p.filters = { subject: "recordings" };
      p.data.replays = [
        {
          id: "game-a",
          game: "a",
          startsAt: 1893888000,
          seconds: 960,
          opponent: "Wings",
        },
      ];
      const screen = html(p);
      expect(screen).toContain(">Team film</h1>");
      expect(screen).toContain('aria-label="Scrimmages"');
      expect(screen.indexOf("Jan 6")).toBeLessThan(screen.indexOf("Jan 1"));
      expect(screen.match(/7 teaching plays, 6 highlights/g)).toHaveLength(6);
      expect(screen).toContain("1–0");
      expect(screen).toContain("Watch 0:12");
      expect(screen).toContain("Game replays");
      expect(screen).toContain("Wings");
      expect(screen).not.toMatch(/No clips|your shift|<video|<iframe|#0|#18/);
      expect(p.jump).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "offers the actual team lesson, paired setup and focus (staff %s)",
    (staff) => {
      const p = props([scrimmage(13)], staff);
      p.page = "coaching";
      const screen = html(p);
      expect(screen).toContain("Team film");
      expect(read(screen).match(/Look inside first\./g)).toHaveLength(1);
      expect(screen).toContain("Pass low if the lane is clear.");
      expect(screen).toContain("Watch 0:12");
      expect(screen).toContain("Practice from film");
      expect(screen).toContain("OnIce, Low outlet");
      expect(screen.includes("TrainAway, ")).toBe(!staff);
      expect(screen).not.toMatch(
        /No clips|During your shift|Reviews<|<video|<iframe/,
      );
    },
  );

  it.each(["findings", "coaching"] as const)(
    "ties #0 to the exact selected report only on %s",
    (page) => {
      const a = scrimmage(6, 0),
        b = scrimmage(13, 0);
      const p = props([b, a]);
      p.page = page;
      p.data.reviews = [recap(b), recap(a)];
      p.filters = { subject: "personal", game: scrimmageKey(a.date) };
      const screen = html(p);
      if (page === "coaching")
        expect(screen).toContain("#0, 1:20 on ice, 2 shifts");
      else {
        expect(screen).toContain("Jersey 0");
        expect(screen).toContain("Video estimates");
        expect(screen).toContain("1:20");
        expect(screen).not.toContain("Overall review");
      }
      expect(screen).toContain("Reviews");
      expect(screen).toContain("Team film");
      expect(screen).toContain("During your shift 1");
      expect(screen).toContain("Outlet on 2030-01-06");
      expect(screen).toContain("Watch 0:12");
      expect(screen).not.toMatch(/Outlet on 2030-01-13|0 findings|#18/);
    },
  );

  it.each(["findings", "coaching"] as const)(
    "shows every linked date, each with its own number, on %s",
    (page) => {
      const latest = scrimmage(13, 0),
        earlier = scrimmage(6, 18),
        absent = scrimmage(11);
      latest.myColor = 14;
      earlier.myColor = 9;
      earlier.skaters = earlier.skaters.map((r) => ({ ...r, number: 18 }));
      const p = props([latest, absent, earlier]);
      p.page = page;
      p.data.reviews = [recap(latest), recap(earlier)];
      const screen = html(p);
      expect(screen).toContain("#0, light blue, 1:20 on ice");
      expect(screen).toContain("#18, blue, 1:20 on ice");
      if (page === "coaching") {
        expect(screen.indexOf("Team film")).toBeLessThan(
          screen.indexOf("What to try"),
        );
        expect(screen.indexOf("What to try")).toBeLessThan(
          screen.indexOf("#0, light blue"),
        );
      }
      expect(screen).not.toContain("Jan 11");
      if (page === "coaching")
        expect(screen).toContain("Jan 13, Outlet on 2030-01-13");
      else {
        expect(screen).toContain("Overall review");
        expect(screen).toContain("Recent scrimmages");
        expect(screen).toContain("2:40");
        expect(screen).not.toMatch(
          /Video estimates|Outlet on|During your shift|Watch 0:12/,
        );
      }
    },
  );
  it("keeps an expired subject, recording or goalie selection out of team film", () => {
    const s = scrimmage(6, 0);
    const p = props([s]);
    for (const filters of [{ subject: "player-gone" }, { game: "missing" }]) {
      p.filters = filters;
      expect(html(p)).not.toMatch(/Team film|Watch|7 teaching plays/);
    }
    p.data.reviews = [recap(s)];
    expect(words(html(p))).toContain("Film not found");
    p.filters = {};
    p.detail = "goalie";
    p.page = "coaching";
    expect(html(p)).toContain("No goalie footage reviewed");
    p.page = "goalies";
    expect(html(p)).toContain(">Reviews</h1>");
    expect(html(p)).not.toMatch(/>Watch|Team film|video estimates/i);
    expect(html(p)).toContain("Next step");
    expect(html(p)).not.toContain("Upload goalie clip");
    expect(html(p)).toContain("Open ice");
  });

  it("keeps a skater’s other games out of the dedicated goalie review", () => {
    const skater = scrimmage(6, 0);
    const p = props([skater]);
    const r = recap(skater);
    const goalie = {
      ...r,
      kind: "game",
      gameId: "net",
      title: "Wolves",
      role: "goalie" as const,
      number: 12,
      seconds: 1854,
    };
    const plan = filmPlan([goalie]);
    p.data.reviews = [r, { ...goalie, plan, drill: filmDrill(plan) }];
    p.page = "goalies";
    const all = html(p);
    expect(all).toContain("Reviews");
    expect(all).toContain("Overall review");
    expect(all).toContain("30:54");
    expect(all).not.toMatch(/1:20|Scrimmage|Next shift|Shift chart|Jersey 0/);
    p.filters = { game: r.gameId };
    expect(words(html(p))).toContain("Film not found");
    p.filters = { game: "net" };
    const selected = html(p);
    expect(selected).toContain("Jersey 12");
    expect(selected).not.toMatch(/Overall review|Jersey 0|Shift chart/);
  });
  it("offers the team archive first in Rally without applying a roster or viewer number", () => {
    const s = scrimmage(6, 0);
    const p = props([s], true);
    p.data.reviews = [recap(s)];
    const screen = html(p);
    expect(screen).toContain("Team or player");
    expect(screen).toContain('aria-label="Scrimmages"');
    expect(
      screen
        .replace("<h1>Reviews</h1>", "")
        .replace("<span>Reviews</span>", ""),
    ).not.toMatch(/on ice|your shift|Reviews</);
    p.page = "coaching";
    expect(read(html(p)).match(/Look inside first\./g)).toHaveLength(1);
    expect(html(p)).not.toContain("your shift");
    p.filters = { subject: "player-me" };
    expect(html(p)).toContain("Reviews");
  });

  it("respects a saved lesson but never substitutes it for a selected date", () => {
    const a = scrimmage(6, 0),
      b = scrimmage(13, 0);
    const p = props([b, a]);
    p.page = "coaching";
    const guide = p.data.learning;
    const card = guide?.cards[1];
    const baseline = card?.samples[0];
    if (!guide || !card || !baseline) throw Error("Missing lesson");
    guide.personal = { id: card.id, baseline, since: p.data.now };
    expect(html(p)).toContain("Outlet on 2030-01-06");
    p.data.reviews = [recap(b)];
    expect(html(p)).toContain("Outlet on 2030-01-13");
    guide.cards = [card];
    const screen = html(p);
    expect(screen).toContain("Reviews");
    expect(screen).toMatch(/Start [A-Za-z][^<]*</);
    expect(screen).not.toMatch(
      /Outlet on 2030-01-06|Practice from film|Watch 0:12/,
    );
  });

  it("drops private context after a jersey change even when the same number appears on both dates", () => {
    const a = scrimmage(6, 0),
      b = scrimmage(13);
    const p = props([b, a]);
    p.data.reviews = [recap(a)];
    p.page = "coaching";
    p.filters = { subject: "personal", game: scrimmageKey(a.date) };
    a.myNumber = undefined;
    expect(html(p)).not.toMatch(/your shift|1:20 on ice|Reviews<|Watch 0:12/);
    p.filters = {};
    p.data.reviews = [];
    expect(html(p)).toContain("Team film");
    const text = html(p).replace(/<[^>]*>/g, "");
    expect(text).not.toMatch(/your shift|#0|1:20 on ice/);
  });

  it("requires the exact scheduled game and listed replay for a game example", () => {
    const p = props([]);
    p.page = "coaching";
    const g = {
      id: "game-exact",
      game: "a",
      startsAt: 1893888000,
      seconds: 900,
      opponent: "Wings",
    };
    p.data.replays = [g];
    const gameCards = studyCards(
      {
        source: g.id,
        game: g.game,
        title: g.opponent,
        startsAt: g.startsAt,
        edition: 1,
        plays: [],
        highlights: [{ kind: "pass", before: 9, at: 10, after: 11 }],
      },
      false,
    );
    p.data.learning = { cards: gameCards };
    expect(html(p)).toContain("Completed pass");
    expect(html(p)).toContain("Watch 0:10");
    for (const change of [
      { id: "other" },
      { game: "new" },
      { startsAt: g.startsAt + 1 },
      { seconds: 10 },
    ]) {
      p.data.replays = [{ ...g, ...change }];
      expect(html(p)).toContain("Game replays");
      expect(html(p)).not.toContain("Watch 0:10");
    }
  });

  it("keeps authorized totals without examples or preview requests and respects both opt-outs", () => {
    const p = props([scrimmage(6)]);
    p.filters = { subject: "recordings" };
    p.data.learning = undefined;
    const screen = html(p);
    expect(screen).toContain("7 teaching plays, 6 highlights");
    expect(screen).toContain("Replay, Sun Jan 6");
    expect(screen).not.toMatch(/Watch 0|During your shift|Practice from film/);
    p.jump = undefined;
    expect(html(p)).not.toContain("Replay,");
    for (const key of ["plus", "hone"] as const) {
      p.data[key] = false;
      expect(html(p).replace("<h1>Reviews</h1>", "")).not.toMatch(
        /Overall|Watch|Team film|7 teaching plays|Replay,|Reviews</,
      );
      p.data[key] = true;
    }
    p.data.scrimmages = undefined;
    p.filters = {};
    expect(words(html(p))).toMatch(/No (film yet|clear observations)/);
  });

  it("disables all date, clip and training controls while a write is pending", () => {
    const s = scrimmage(6, 0);
    const p = props([s]);
    p.busy = true;
    for (const page of ["findings", "team", "coaching"] as const) {
      const team = page === "team";
      p.page = team ? "findings" : page;
      p.staff = team;
      for (const reviews of [[], [recap(s)]]) {
        p.data.reviews = reviews;
        const screen = html(p, team ? "team" : "review");
        const controls = screen.match(/<(?:button|select)\b[^>]*>/g) ?? [];
        expect(controls.length).toBeGreaterThan(0);
        if (page === "coaching") {
          // A disabled group holds what is in it; watching a clip or a drawing
          // saves nothing.
          const open = screen
            .replace(/<fieldset[^>]*disabled=""[^>]*>.*?<\/fieldset>/gs, "")
            .match(/<(?:button|select)\b[^>]*>/g);
          for (const control of open ?? [])
            if (
              !/aria-label="(?:Play|Previous clip|Next clip)|hone-(?:clip|reel|ruler)/.test(
                control,
              )
            )
              expect(control).toContain("disabled");
          continue;
        }
        expect(screen).toContain(`<h1 class="sr-only">Reviews</h1>`);
        const [before = "", inside = ""] = screen.split(
          '<fieldset class="hr-content" disabled="">',
        );
        const [, after = ""] = inside.split("</fieldset>");
        expect(inside).toMatch(/<(?:button|select)\b/);
        expect(before + after).not.toMatch(/<(?:button|select)\b/);
      }
    }
  });

  it("does not replace an issued finding with the archive", () => {
    const s = scrimmage(6, 0);
    const p = props([s]);
    const f: Finding = {
      key: "press1",
      hits: 2,
      seen: 3,
      unclear: 0,
      games: [
        {
          id: "game",
          title: "Match",
          at: s.startsAt,
          hits: 2,
          seen: 3,
          unclear: 0,
          clips: [],
        },
      ],
    };
    p.data.evidence = {
      personal: [],
      team: [f],
      players: [],
      scouts: [],
      matchups: [],
    };
    expect(html(p)).toContain("2 of 3");
    expect(html(p)).not.toContain("7 teaching plays");
    p.page = "coaching";
    expect(html(p)).toMatch(/Start [A-Za-z][^<]*</);
    expect(html(p)).not.toContain("Look inside first.");
  });

  it("gives each habit and each time the drill board where there is no film of it", () => {
    const s = scrimmage(6, 0);
    const p = props([s]);
    const finding = (key: Finding["key"]): Finding => ({
      key,
      hits: 2,
      seen: 3,
      unclear: 0,
      games: [
        {
          id: "game",
          title: "Match",
          at: s.startsAt,
          hits: 2,
          seen: 3,
          unclear: 0,
          clips: [],
        },
      ],
    });
    p.data.learning = { cards: [] };
    p.data.evidence = {
      personal: [],
      team: [finding("press1"), finding("offside")],
      players: [],
      scouts: [],
      matchups: [],
    };
    p.page = "coaching";
    const screen = html(p);
    const board = '<span class="hone-drills__still"';
    // Two habits, and the one time the chosen habit came up.
    expect(screen.split(`<span class="hf-still">${board}`)).toHaveLength(4);
    expect(screen).toMatch(/class="list-row__fact"[^>]*>[^<]*\d+ of \d+/);
    expect(screen).toMatch(
      /class="list-row__lead"><span class="hf-still"><span class="hone-drills__still"/,
    );
    expect(screen).not.toContain('<span class="hf-still"></span>');
  });
});

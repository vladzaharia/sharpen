import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { briefing, goalieCounters } from "../../../../src/team/coaching/reads";
import {
  type Finding,
  type Metric,
  type ScoutProfile,
  topics,
} from "../../../../src/team/coaching/topics";
import type { HoneData, HoneGame } from "../../../../src/team/coaching/view";
import { filmDrill, filmPlan } from "../../../../src/team/film-plan";
import { motion } from "../../../../src/training/motion";
import { summaries } from "../../../../src/training/summary";
import { get } from "../../../client";
import { honeQuery } from "../data";
import { filmLink, honeEntry, honeSearch, reviewLink } from "../links";
import { Film } from "./finding";
import { ReviewSurface } from "./index";
import {
  benchReads,
  count,
  disputeRequest,
  firstShift,
  forGame,
  meetings,
  observationTime,
  personalGame,
  type ReviewProps,
  resolve,
} from "./model";
import { reportLink } from "./report-model";

vi.mock("../../../client", async (original) => ({
  ...(await original<object>()),
  get: vi.fn(async () => ({})),
}));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("./review.css?url", () => ({ default: "/review.css" }));
vi.mock("../learn/clips.css?url", () => ({ default: "/clips.css" }));
vi.mock("../film/still", async (original) => ({
  ...(await original<object>()),
  FilmStill: () => null,
}));
vi.mock("./frame.css?url", () => ({ default: "/frame.css" }));
vi.mock("./finding.css?url", () => ({ default: "/finding.css" }));
vi.mock("./bench.css?url", () => ({ default: "/bench.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("../replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../../../shell/side.css?url", () => ({ default: "/side.css" }));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("../../../shell/stage", async (actual) => ({
  ...(await actual<typeof import("../../../shell/stage")>()),
  useTop: vi.fn(),
}));
vi.mock("../prep.css?url", () => ({ default: "/prep.css" }));
vi.mock("../prep-mine.css?url", () => ({ default: "/prep-mine.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../film/gap.css?url", () => ({ default: "/gap.css" }));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/moments.css?url", () => ({ default: "/moments.css" }));
vi.mock("../replay/rink.css?url", () => ({ default: "/rink.css" }));
vi.mock("../replay/answer.css?url", () => ({ default: "/answer.css" }));
vi.mock("../../../shell/side.css?url", () => ({ default: "/side.css" }));
const now = 1800000000;
const self = { id: "one", name: "Skater A", number: "0" };
const other = { id: "two", name: "Skater B", number: "00" };
const game: HoneGame = {
  id: "first",
  startsAt: now - 4000,
  endsAt: now - 400,
  opponent: "a",
  kind: "game",
  title: "Club A",
  unit: [],
  spot: null,
  official: {
    goalie: false,
    goals: 0,
    assists: 1,
    points: 1,
    pim: 0,
    saves: 0,
    goalsAgainst: 0,
  },
};
function sample(key: Metric): Finding {
  return {
    key,
    hits: 3,
    seen: 5,
    unclear: 1,
    games: [
      {
        id: game.id,
        at: game.startsAt,
        title: game.title,
        hits: 1,
        seen: 3,
        unclear: 1,
        clips: [
          { id: "not-a-url", angle: "rink", score: 82, at: 18, matched: false },
        ],
      },
      {
        id: "second",
        at: now - 86400,
        title: "Club B",
        hits: 2,
        seen: 2,
        unclear: 0,
        clips: [],
      },
    ],
  };
}
const side: ScoutProfile = {
  id: "a",
  name: "Club A",
  played: 2,
  last: game.startsAt,
  findings: [sample("scout1"), sample("scout4")],
};
const unit = { players: [self.id, other.id], findings: [sample("press1")] };
const direct = {
  ...sample("press1"),
  games: sample("press1").games.slice(0, 1),
  seen: 3,
  hits: 1,
};
function data(): HoneData {
  return {
    team: "club",
    name: "Our club",
    hone: true,
    plus: true,
    reviewVersions: { first: "a".repeat(24), second: "b".repeat(24) },
    now,
    practice: {
      revision: 1,
      favorites: [],
      plan: null,
      shared: [],
      log: [],
      roster: [self, other],
      self,
      priorities: [],
    },
    last: game,
    next: {
      ...game,
      id: "future",
      spot: "Goalie",
      startsAt: now + 3600,
      endsAt: now + 7200,
      official: null,
    },
    evidence: {
      personal: [sample("onTime")],
      players: [{ id: other.id, findings: [sample("hold")] }],
      scouts: [side],
      matchups: [
        { id: side.id, name: side.name, findings: [direct], units: [] },
      ],
      team: [sample("touch")],
    },
    notes: [
      { game: "first", title: "Club A", at: game.startsAt, note: "Staff note" },
    ],
  };
}
const clip = vi.fn<ReviewProps["clip"]>();
const props = (): ReviewProps => ({
  data: data(),
  start: "review",
  staff: false,
  dispute: vi.fn(),
  onBack: vi.fn(),
  practice: vi.fn(),
  clip,
});
const render = (extras: Partial<ReviewProps>) =>
  renderToStaticMarkup(<ReviewSurface {...props()} {...extras} />);

describe("coaching review", () => {
  it("re-resolves shared film and matchup links using only the recipient's grant", () => {
    const d = data();
    const subject = {
      kind: "matchup",
      id: side.id,
      unit: unit.players,
    } as const;
    d.evidence?.matchups[0]?.units.push(unit);
    const example = {
      name: "film",
      subject,
      key: "press1",
      game: game.id,
    } as const;
    const search = honeSearch(
      reviewLink({ ...example, watch: "private-clip" }),
    );
    expect(search).toEqual({
      section: "film",
      subject: expect.stringMatching(/^match-[a-f0-9]{16}$/),
      detail: "press1",
      game: game.id,
    });
    const visit = honeEntry(search);
    expect(filmLink(d, true, visit)).toEqual(example);
    expect(filmLink(d, false, visit)).toBeUndefined();
    expect(filmLink({ ...d, plus: false }, true, visit)).toBeUndefined();
    expect(filmLink(data(), true, visit)).toBeUndefined();
    const match = { name: "match", id: side.id, key: "press1" } as const;
    const linked = honeEntry(honeSearch(reviewLink(match)));
    expect(reportLink(d, "matchups", linked.detail ?? "")).toEqual(match);
    expect(reportLink(d, "matchups", `${linked.detail}.extra`)).toEqual({
      name: "match",
      id: "",
    });
  });
  it("keeps two #0 sweaters separate in the staff list and each authorized review", () => {
    const d = data();
    if (!d.evidence) throw Error();
    const blue = { ...self, number: "17" };
    const red = { ...other, number: "33" };
    d.practice.self = blue;
    d.practice.roster = [blue, red];
    function session(color: number) {
      const finding = sample("touch");
      finding.games = finding.games.slice(0, 1).map((g) => ({
        ...g,
        session: "scrimmage",
        print: { number: 0, color },
        clips: [],
      }));
      return [finding];
    }
    d.evidence.personal = session(9);
    d.evidence.players = [
      { id: red.id, findings: session(4) },
      { id: blue.id, findings: session(9) },
    ];
    const staff = {
      data: d,
      start: "players",
      game: game.id,
      staff: true,
    } as const;
    const list = render(staff);
    expect(list.match(/, Jersey 0, /g)).toHaveLength(2);
    const rows = list.split("</li>");
    expect(rows[0]).toMatch(/You.*Blue/);
    expect(rows[1]).toMatch(/Skater B.*Red/);
    expect(list).not.toMatch(/Jersey (17|33)/);
    const theirs = render({ ...staff, player: red.id });
    expect(theirs).toContain('aria-label="Jersey 0"');
    expect(theirs).toContain("Red");
    expect(theirs).not.toMatch(/Blue|Jersey 33|Skater A/);
    const mine = render({ data: d, game: game.id, player: red.id });
    expect(mine).toContain('aria-label="Jersey 0, you"');
    expect(mine).toContain("Blue");
    expect(mine).not.toMatch(/Red|Jersey 17|Skater B/);
    expect(render({ ...staff, data: { ...d, plus: false } })).not.toMatch(
      /Blue|Red|Jersey 0/,
    );
  });

  it("uses the reviewed denominator when clips expire and separates unclear plays", () => {
    const f = sample("onTime");
    expect(forGame([f], "second")[0]).toMatchObject({
      seen: 2,
      hits: 2,
      unclear: 0,
    });
    expect(forGame([f], "first")[0]).toMatchObject({
      seen: 3,
      hits: 1,
      unclear: 1,
    });
    expect(forGame([f], "missing")).toEqual([]);
    expect(count(f)).toBe("3 of 5");
    expect(observationTime(-31.4)).toBe("−0:31");
  });
  it("keeps a player's private review separate from staff choices and official results", () => {
    const html = render({ player: other.id, game: game.id });
    expect(html).toContain("Official stats");
    expect(html).toContain("Report a wrong jersey");
    expect(html).toContain("On-time entries");
    expect(html).not.toMatch(/Staff note|Skater B|Pucks held|Video estimates/);
    expect(render({ start: "players", player: other.id })).toContain(
      "Review unavailable",
    );
    const staff = render({ start: "players", player: other.id, staff: true });
    expect(staff).toContain("Skater B");
    expect(staff).toContain("Pucks held");
    expect(staff).not.toMatch(
      /Official stats|Report a wrong jersey|On-time entries/,
    );
    expect(render({ data: { ...data(), plus: false } })).not.toContain(
      "On-time entries",
    );
  });
  it("shows only confirmed game evidence when no personal review exists", () => {
    const d = data();
    const html = render({ data: { ...d, evidence: undefined } });
    expect(html).toContain("Official stats");
    expect(html).not.toMatch(/Report a wrong jersey|Video estimates/);
    expect(render({ game: "withdrawn" })).not.toMatch(
      /On-time entries|Official stats/,
    );
  });
  it("keeps skater coaching out of a goalie first shift and goalie instructions out of scrimmages", () => {
    const d = data();
    if (!d.evidence || !d.next) throw Error();
    d.evidence.personal.push(sample("goalieSet"));
    const html = render({ data: d, start: "prep" });
    expect(html).toContain("Set at release");
    expect(html).not.toMatch(/On-time entries|Wall receptions/);
    const scrimmage = render({
      data: { ...d, next: { ...d.next, kind: "scrimmage" } },
      start: "prep",
    });
    expect(scrimmage).toContain("On-time entries");
    expect(scrimmage).not.toContain("Set at release");
  });
  it("uses goalie evidence alone for goalie prep without guessing after mixed roles", () => {
    const goalie = sample("hold");
    expect(firstShift(game, [goalie], [])).toMatchObject({
      goalie: true,
      focus: goalie,
    });
    expect(
      firstShift(game, [goalie, sample("touch")], []).focus,
    ).toBeUndefined();
    expect(
      firstShift({ ...game, kind: "scrimmage" }, [goalie], []).focus,
    ).toBeUndefined();
  });
  it("uses the cue’s own evidence on player and staff game cards", () => {
    const d = data();
    if (!d.evidence || !d.next) throw Error();
    expect(briefing(d, false)).toMatchObject({
      focus: { key: "scout1" },
      cue: goalieCounters.scout1?.action,
    });
    d.next.spot = "Line 2, left wing";
    expect(briefing(d, false)).toMatchObject({
      focus: { key: "onTime" },
      cue: topics.onTime.action,
    });
    expect(briefing(d, true)).toMatchObject({
      focus: { key: "scout1" },
      cue: topics.scout1.action,
    });
    d.evidence.personal = [];
    expect(briefing(d, false)?.focus?.key).toBe("touch");
    d.next.kind = "scrimmage";
    expect(briefing(d, true)?.focus?.key).toBe("touch");
    expect(briefing(d, true)?.counter).toBeUndefined();
  });
  it("binds the confirmation to the issued version even when only ice time changes", () => {
    const d = data();
    const review = {
      gameId: game.id,
      startsAt: game.startsAt,
      title: game.title,
      personId: self.id,
      name: self.name,
      number: 12,
      role: "skater" as const,
      seconds: 120,
      shifts: 4,
      longest: 30,
      goalsFor: 0,
      goalsAgainst: 0,
      partners: [],
      url: "",
      official: game.official,
    };
    const plan = filmPlan([review]);
    const recap = { ...review, plan, drill: filmDrill(plan) };
    d.reviews = [recap];
    const pending = personalGame(d, game.id);
    if (!pending) throw Error("Missing review");
    expect(render({ data: d })).toContain("2:00");
    expect(disputeRequest(pending, personalGame(d))).toEqual({
      action: "dispute",
      game: game.id,
      version: "a".repeat(24),
    });
    d.reviews = [{ ...recap, seconds: 300 }];
    d.reviewVersions = { ...d.reviewVersions, first: "c".repeat(24) };
    expect(render({ data: d })).toContain("5:00");
    const replacement = personalGame(d, game.id);
    if (!replacement) throw Error("Missing replacement");
    expect(disputeRequest(pending, replacement)).toBeUndefined();
    expect(pending.version).toBe("a".repeat(24));
    expect(disputeRequest(replacement, personalGame(d))).toEqual({
      action: "dispute",
      game: game.id,
      version: "c".repeat(24),
    });
  });
  it("does not offer a dispute without a server version for this game", () => {
    const d = data();
    const versions: HoneData["reviewVersions"][] = [
      undefined,
      { second: "b".repeat(24) },
      { first: "" },
    ];
    for (const reviewVersions of versions) {
      const missing = { ...d, reviewVersions };
      expect(personalGame(missing, game.id)).toBeUndefined();
      expect(render({ data: missing })).not.toContain("Report a wrong jersey");
    }
  });
  it("rejects stale controls after the game, player or permission changes", () => {
    const d = data();
    const pending = personalGame(d, "second");
    if (!pending) throw Error("Missing history");
    expect(disputeRequest(pending, personalGame(d, "second"))).toEqual({
      action: "dispute",
      game: "second",
      version: "b".repeat(24),
    });
    d.reviewVersions = { first: pending.version, second: "e".repeat(24) };
    expect(disputeRequest(pending, personalGame(d))).toBeUndefined();
    expect(disputeRequest(pending, personalGame(d, "second"))).toBeUndefined();
    expect(disputeRequest(pending, undefined)).toBeUndefined();
    expect(personalGame({ ...d, plus: false }, game.id)).toBeUndefined();
    d.practice.self = null;
    expect(personalGame(d, game.id)).toBeUndefined();
  });
  it("requires a new confirmation when a reviewed clip changes", () => {
    const d = data();
    const original = personalGame(d, game.id);
    expect(original?.id).toEqual(game.id);
    expect(personalGame(d, "unknown")).toBeUndefined();
    d.evidence?.personal[0]?.games[0]?.clips.pop();
    d.reviewVersions = { ...d.reviewVersions, first: "d".repeat(24) };
    expect(personalGame(d, game.id)?.version).not.toBe(original?.version);
    if (d.evidence) d.evidence.personal = [];
    expect(personalGame(d, game.id)).toBeUndefined();
  });
  it("uses up to five team and opponent bench cues without adding private ones", () => {
    const cues = benchReads(
      {
        scouts: [],
        matchups: [],
        personal: [],
        players: [],
        team: [
          sample("goalieSet"),
          sample("touch"),
          sample("change"),
          sample("press1"),
          sample("support"),
        ],
        group: undefined,
      },
      side,
    );
    expect(cues.map((c) => c.finding.key)).toEqual([
      "scout1",
      "touch",
      "scout4",
      "change",
      "press1",
    ]);
    expect(benchReads(undefined)).toEqual([]);
    const html = render({ start: "prep", staff: true });
    expect(html).not.toMatch(
      /On-time entries|Pucks held|Report a wrong jersey/,
    );
    expect(html).toContain("Wide entries");
  });
  it("links both clubs once and excludes unrelated fixtures from a matchup counter", () => {
    const rows = meetings([side, { ...side, id: "b", name: "Club B" }]);
    expect(rows.map((g) => g.sides.length)).toEqual([2, 2]);
    const d = data();
    const direct = resolve(d, { kind: "scout", id: "a", direct: true });
    expect(direct.findings?.[0]).toMatchObject({
      hits: 1,
      seen: 3,
      unclear: 1,
    });
    expect(direct.findings?.[0]?.games).toHaveLength(1);
    const subject = { kind: "matchup", id: "a", unit: unit.players } as const;
    d.evidence?.matchups[0]?.units.push(unit);
    expect(resolve(d, subject).findings).toEqual(unit.findings);
    d.evidence?.matchups[0]?.units.pop();
    expect(resolve(d, subject).findings).toBeUndefined();
  });
  it("leads with the teaching example on stacked screens, names the sample and defers every media request", () => {
    const surface = {
      ...props(),
      practice: vi.fn(),
      open: vi.fn(),
      report: vi.fn(),
      select: vi.fn(),
    };
    for (const key of ["onTime", "scout1"] as const) {
      const html = renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <Film
            clip={clip}
            surface={surface}
            page={{
              name: "film",
              key,
              subject:
                key === "onTime"
                  ? { kind: "personal" }
                  : { kind: "scout", id: "a" },
            }}
          />
        </QueryClientProvider>,
      );
      expect(html).toContain("What happened");
      expect(html).toContain("What to do");
      // A player's own next step needs no line over it; a scout's does.
      expect(html).not.toContain("Next shift");
      expect(html.includes("How to counter")).toBe(key !== "onTime");
      expect(html).toContain(`<h2>${topics[key].name} `);
      expect(html).toContain("3 of 5");
      expect(html.indexOf("3 of 5")).toBeLessThan(
        html.indexOf(key === "onTime" ? "Keep doing" : "What counts"),
      );
      expect(html).not.toContain("unclear");
      expect(html.indexOf("Teaching example")).toBeGreaterThan(0);
      expect(html.indexOf("Teaching example")).toBeLessThan(
        html.indexOf("Recent games"),
      );
      expect(html).not.toContain("aria-expanded");
      expect(html).not.toMatch(
        /(?:src|href|poster)="[^"]*not-a-url|<video[^>]* src=|<iframe/,
      );
    }
    expect(clip).not.toHaveBeenCalled();
  });
  it("opens only the requested, still-visible clip for the selected game", () => {
    const dataForGame = data();
    const current = dataForGame.evidence?.personal[0]?.games[0];
    if (!current) throw Error();
    current.clips.push({
      id: "target",
      angle: "rink",
      score: 98,
      at: 64.5,
      matched: true,
    });
    const example = {
      name: "film",
      key: "onTime",
      subject: { kind: "personal" },
      game: "first",
    } as const;
    const markup = (game: string, watch: string) =>
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <Film
            page={{ ...example, game, watch }}
            surface={{
              ...props(),
              practice: vi.fn(),
              data: dataForGame,
              open: vi.fn(),
              select: vi.fn(),
              report: vi.fn(),
            }}
            clip={clip}
          />
        </QueryClientProvider>,
      );
    const html = markup("first", "target");
    // The clip that was named is in the frame, with its neighbor beside it.
    expect(html).toContain('data-film="target"');
    expect(html).toMatch(/<span>Clip <\/span>\d of 2/);
    expect(html).toContain("1:04");
    expect(html).toContain("1 of 3");
    for (const other of [
      markup("second", "target"),
      markup("first", "withdrawn"),
    ]) {
      expect(other).not.toContain('data-film="target"');
      expect(other).toContain("Film no longer available");
    }
    expect(clip).not.toHaveBeenCalled();
  });
  it("has both illustrations and the correct practice destination for every topic", () => {
    for (const topic of Object.values(topics)) {
      expect(motion[topic.scheme]?.show).toBeDefined();
      expect(motion[topic.scheme]?.avoid).toBeDefined();
      expect(summaries[topic.drill]?.title).toBeTruthy();
    }
  });
});

describe("Player coaching opened by a player", () => {
  it("says it is the Captains' and reads nothing of the team's findings", async () => {
    const html = render({ start: "players", openVisit: vi.fn() });
    expect(html).toContain("For Captains");
    for (const way of ["Reviews", "Reviewed clips", "Drills"])
      expect(html).toContain(`>${way}<`);
    expect(html).not.toContain(topics.touch.name);
    expect(html).not.toContain(other.name);
    expect(clip).not.toHaveBeenCalled();
    const query = honeQuery("guild", "club", false);
    await (query.queryFn as (c: object) => Promise<unknown>)({
      signal: new AbortController().signal,
    });
    expect(vi.mocked(get).mock.calls.map(([url]) => url)).toEqual([
      "/api/player/hone",
    ]);
  });
});

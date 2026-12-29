import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { opportunities } from "../../../src/team/coaching/learning-options";
import type {
  Focus,
  Learning,
  Opportunity,
} from "../../../src/team/coaching/learning-types";
import { comparisonGames } from "../../../src/team/coaching/reads";
import { highlightId } from "../../../src/team/coaching/replay-highlights";
import type { Finding, Metric } from "../../../src/team/coaching/topics";
import type { HoneData, HoneGame } from "../../../src/team/coaching/view";
import type { Search } from "../../router";
import type { Visit } from "./data";
import { honeEntry, honeHistory, type ReplayReturn } from "./data";
import { HoneFooter } from "./entry";
import { focusView } from "./focus/model";
import {
  currentFocus,
  draftExample,
  gameFocus,
  learningVisit,
  opportunityFor,
} from "./learning";
import { type ReviewReturn, resolve } from "./review/model";
import { assignment, choices, setupCode } from "./training-choice";

const { query, links } = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return { query: vi.fn(), links: [] as Search[] };
});
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: query,
}));
vi.mock("../../workspace", async (original) => ({
  ...(await original<typeof import("../../workspace")>()),
  useWorkspace: () => ({ guild: "server" }),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({ player: "old-player", game: "old-game", replay: "11" }),
  Link: ({ search }: { search: Search }) => {
    links.push(search);
    return null;
  },
}));

const last: HoneGame = {
  id: "played",
  title: "Wings",
  opponent: "away",
  startsAt: 1800000000,
  endsAt: 1800003600,
  kind: "game",
  spot: "Left wing",
  unit: [],
  official: null,
};
const next: HoneGame = {
  ...last,
  id: "scheduled",
  startsAt: last.startsAt + 86400,
  endsAt: last.endsAt + 86400,
};
const me = { id: "self", name: "Sam" };
const mine = { kind: "personal" } as const;
const group = { kind: "team", group: true } as const;
const scout = { kind: "scout", id: next.opponent, group: true } as const;

function finding(key: Metric, id: string, game = last.id): Finding {
  const count = { hits: 1, seen: 3, unclear: 1 };
  return {
    key,
    ...count,
    games: [
      {
        ...count,
        id: game,
        title: last.title,
        at: last.startsAt,
        clips: [{ id, at: 37.125, angle: "rink", matched: true, score: 90 }],
      },
    ],
  };
}

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing learning fixture");
  return value;
}

function pin(card: Opportunity): Focus {
  return {
    id: card.id,
    since: last.endsAt + 1,
    baseline: required(card.samples[0]),
  };
}

function fixture() {
  const evidence: NonNullable<HoneData["evidence"]> = {
    team: [finding("press2", "group-clip")],
    personal: [finding("onTime", "private-clip")],
    players: [{ id: "other", findings: [finding("support", "their-clip")] }],
    matchups: [],
    scouts: [
      {
        id: scout.id,
        name: last.title,
        played: 1,
        last: last.startsAt,
        findings: [finding("scout3", "scout-clip", "meeting")],
      },
    ],
  };
  const learning: Learning = { cards: [] };
  const data: HoneData = {
    team: "ours",
    name: "Home",
    now: last.endsAt + 10,
    hone: true,
    plus: true,
    practice: {
      self: me,
      plan: null,
      priorities: [],
      favorites: [],
      shared: [],
      log: [],
      roster: [me],
      revision: 1,
    },
    next: { ...next },
    last: { ...last },
    evidence,
    learning,
  };
  learning.cards = opportunities(data, false, []);
  function get(
    source: Opportunity["source"],
    role: Opportunity["role"] = "skater",
  ) {
    return required(
      learning.cards.find((c) => c.source === source && c.role === role),
    );
  }
  const personal = get("personal"),
    team = get("team"),
    goalie = get("opponent", "goalie");
  learning.personal = pin(personal);
  learning.team = pin(team);
  return {
    data,
    evidence,
    learning,
    team,
    personal,
    goalie,
    counter: get("opponent"),
  };
}

describe("Practice from a specific decision", () => {
  it("round trips only the exact subject, read and game from the authorized examples", () => {
    const { data, personal, team, counter, goalie } = fixture();
    for (const [card, subject, game, watch] of [
      [personal, mine, last.id, "private-clip"],
      [team, group, last.id, "group-clip"],
      [counter, scout, "meeting", "scout-clip"],
      [goalie, { ...scout, goalie: true }, "meeting", "scout-clip"],
    ] as const) {
      const jump = required(card.samples[0]?.jump);
      const visit = learningVisit(jump);
      expect(visit).toStrictEqual({
        page: "review",
        example: {
          name: "film",
          subject,
          key: card.key,
          game,
          watch,
        },
      });
      const e = required(visit.example);
      expect(opportunityFor(data, e.subject, e.key, e.game)).toBe(card);
      expect(
        opportunityFor(data, subject, card.key, "wrong-game"),
      ).toBeUndefined();
      expect(opportunityFor(data, subject, undefined, game)).toBeUndefined();
    }
    expect(opportunityFor(data, mine, team.key, last.id)).toBeUndefined();
    expect(opportunityFor(data, group, personal.key, last.id)).toBeUndefined();
    for (const kind of ["player", "matchup"] as const)
      expect(
        opportunityFor(data, { kind, id: me.id }, personal.key, last.id),
      ).toBeUndefined();
  });

  it("never falls back to a skater, a different opponent or a newly scheduled game", () => {
    const { data, learning, counter, goalie } = fixture();
    const inNet = { ...scout, goalie: true };
    const match = () => opportunityFor(data, inNet, goalie.key, "meeting");
    expect(match()).toBe(goalie);
    learning.cards = [counter];
    expect(match()).toBeUndefined();
    learning.cards = [goalie];
    expect(opportunityFor(data, scout, counter.key)).toBeUndefined();
    expect(
      opportunityFor(data, { ...inNet, id: "other" }, goalie.key),
    ).toBeUndefined();
    data.next = { ...next, opponent: "other" };
    expect(match()).toBeUndefined();
    data.next = null;
    expect(match()).toBeUndefined();
  });

  it("keeps a counter tied to a shared hit even if a club or date changes", () => {
    const { data, counter, evidence } = fixture();
    const read = required(evidence.scouts[0]);
    const card = () => opportunityFor(data, scout, counter.key, "meeting");
    const s = required(counter.samples[0]);
    const jump = s.jump;
    if (jump?.kind !== "clip") throw new Error("Missing scout clip");
    expect(card()).toBe(counter);
    const meeting = () =>
      opportunityFor(
        data,
        { kind: "scout", id: scout.id, direct: true },
        counter.key,
      );
    expect(meeting()).toBeUndefined();
    evidence.matchups.push({
      id: scout.id,
      name: "Wings",
      findings: [],
      units: [],
      meetings: [{ id: "meeting", at: last.startsAt, title: "Wings" }],
    });
    expect(meeting()).toBe(counter);
    for (const change of [
      { opponent: "elsewhere" },
      { key: "scout1" as const },
      { game: "other" },
    ]) {
      s.jump = { ...jump, ...change };
      expect(card()).toBeUndefined();
    }
    // Expiring the footage doesn't invalidate a measured observation.
    s.jump = undefined;
    expect(card()).toBe(counter);
    const row = required(read.findings[0]?.games[0]);
    row.hits = 0;
    expect(card()).toBeUndefined();
    row.hits = 1;
    read.group = [];
    expect(card()).toBeUndefined();
  });

  it.each(["hone", "plus"] as const)(
    "closes every coaching entry after losing %s",
    (flag) => {
      const { data, personal } = fixture();
      data[flag] = false;
      for (const staff of [true, false]) {
        expect(currentFocus(data, staff)).toBeUndefined();
        expect(assignment(data, staff)).toBeUndefined();
        expect(choices(data, staff).coach).toBeUndefined();
        expect(gameFocus(data, staff, next.id)).toEqual([]);
        expect(
          draftExample(data, staff, "group-clip", "press2"),
        ).toBeUndefined();
        expect(focusView(data, staff, "team").selected).toBeUndefined();
      }
      expect(opportunityFor(data, mine, personal.key, last.id)).toBeUndefined();
    },
  );

  it("keeps the aggregate game comparison when newer practice has the same key", () => {
    const { data, evidence, learning } = fixture();
    const f = required(evidence.personal[0]);
    const practice = required(
      finding(f.key, "practice-clip", "training").games[0],
    );
    f.games.unshift({
      ...practice,
      at: practice.at + 3600,
      session: "practice",
    });
    learning.cards = opportunities(data, false, []);
    const link = (game?: string) =>
      opportunityFor(data, mine, f.key, game)?.samples.map((s) => s.game);
    expect(link("training")).toEqual(["training"]);
    expect(link(last.id)).toEqual([last.id]);
    expect(link()).toEqual(comparisonGames(f).map((g) => g.id));
  });
});

describe("Lineup examples", () => {
  it("resolves only a staff link with the original competitive clip and key", () => {
    const { data, evidence } = fixture();
    const f = required(evidence.team[0]);
    f.games.unshift(required(finding("press2", "newer", "new-game").games[0]));
    for (const [watch, key, subject, game] of [
      ["group-clip", "press2", { kind: "team" }, last.id],
      ["scout-clip", "scout3", scout, "meeting"],
    ] as const) {
      const entry = honeEntry({
        section: "example",
        game: watch,
        detail: key,
        player: "other",
        replay: "55",
      });
      expect(entry).toStrictEqual({
        page: "example",
        game: watch,
        detail: key,
      });
      expect(
        draftExample(data, false, entry.game, entry.detail),
      ).toBeUndefined();
      expect(draftExample(data, true, entry.game, entry.detail)).toMatchObject({
        name: "film",
        subject,
        key,
        game,
        watch,
      });
      expect(draftExample(data, true, entry.game, "finish")).toBeUndefined();
      expect(draftExample(data, true, entry.game)).toBeUndefined();
    }
    expect(draftExample(data, true, "private-clip", "onTime")).toBeUndefined();
    expect(draftExample(data, true, "their-clip", "support")).toBeUndefined();
    const old = required(f.games.find((g) => g.id === last.id));
    for (const session of ["scrimmage", "practice"] as const) {
      old.session = session;
      expect(draftExample(data, true, "group-clip", f.key)).toBeUndefined();
    }
    delete old.session;
    old.clips = [];
    expect(draftExample(data, true, "group-clip", f.key)).toBeUndefined();
    expect(
      draftExample({ ...data, evidence: undefined }, true, "newer", f.key),
    ).toBeUndefined();
  });

  it("uses only group evidence for a shared cue and its history", () => {
    const { data, evidence, team } = fixture();
    const safe = [...evidence.team];
    evidence.group = safe;
    evidence.team = [
      finding("press2", "private-copy"),
      ...required(evidence.players[0]).findings,
    ];
    const example = required(
      learningVisit(required(team.samples[0]?.jump)).example,
    );
    expect(resolve(data, example.subject).findings).toEqual(safe);
    const previous = { ...data, next: null, learning: undefined };
    expect(assignment(previous, true)?.example).toEqual({
      name: "film",
      game: last.id,
      subject: group,
      key: team.key,
    });
    evidence.group = [];
    expect(assignment(previous, true)).toBeUndefined();
    expect(assignment(previous, false)?.example?.subject).toEqual(mine);
  });

  it("keeps a private camera cut in its permitted report, out of shared counters and their drill links", () => {
    const { data, evidence, counter } = fixture();
    const other = required(evidence.scouts[0]);
    other.group = [...other.findings];
    other.findings = [
      finding("scout3", "other-camera", "private-game"),
      ...other.group,
    ];
    const visit = required(
      learningVisit(required(counter.samples[0]?.jump)).example,
    );
    expect(resolve(data, visit.subject).findings).toEqual(other.group);
    expect(resolve(data, { kind: "scout", id: other.id }).findings).toEqual(
      other.findings,
    );
    expect(draftExample(data, true, "other-camera", "scout3")).toBeUndefined();
    expect(draftExample(data, true, "scout-clip", "scout3")).toMatchObject({
      subject: scout,
      game: "meeting",
    });
    const hub = { ...data, learning: undefined };
    const route = required(assignment(hub, true)?.example);
    expect(resolve(hub, route.subject).findings).toEqual(other.group);
    expect(
      opportunities(hub, true, [])
        .filter((x) => x.source === "opponent")
        .flatMap((o) => o.samples.map((s) => s.game)),
    ).toEqual(["meeting", "meeting"]);
    other.group = [];
    expect(resolve(data, visit.subject).findings).toEqual([]);
    expect(
      opportunities(hub, true, []).some((x) => x.source === "opponent"),
    ).toBe(false);
    expect(assignment(hub, true)?.example?.subject).toEqual(group);
  });

  it("refuses an individual clip also listed in the broad staff team report", () => {
    const { data, evidence } = fixture();
    const theirRead = required(evidence.players[0]?.findings[0]);
    evidence.group = [...evidence.team];
    evidence.team.push(theirRead);
    expect(
      draftExample(data, true, "their-clip", theirRead.key),
    ).toBeUndefined();
  });
});

describe("Learning visits and Back", () => {
  it("keeps the very first stop of an archived play, even on the opening frame", () => {
    const game = "2030-01-06";
    const entry = learningVisit({
      kind: "replay",
      id: `scrimmage-${game}`,
      at: 0,
      start: 0,
      play: 0,
      step: 0,
    });
    const bookmark = { game, at: 0, start: 0, playIndex: 0, step: 0 };
    expect(entry).toStrictEqual({ page: "scrimmages", game, at: 0, bookmark });
    const stack = honeHistory([{ page: "focus", detail: "archive" }], entry);
    expect(honeHistory(stack, "back")).toStrictEqual([
      { page: "focus", detail: "archive" },
    ]);
  });

  it("keeps coincident highlights distinct from each other and from a clock jump", () => {
    const at = 120.000001;
    for (const id of ["game-reel", "scrimmage-2030-01-06"]) {
      const target = { kind: "replay", id, at } as const;
      const [page, game] =
        id === "game-reel" ? ["replays", id] : ["scrimmages", "2030-01-06"];
      const plain = { page, game, at };
      expect(learningVisit(target)).toStrictEqual(plain);
      expect(learningVisit({ ...target, start: 0 })).toStrictEqual(plain);
      expect(learningVisit({ ...target, play: 0, step: 0 })).toStrictEqual(
        plain,
      );
      const shot = learningVisit({ ...target, highlight: "shot" });
      const save = learningVisit({ ...target, highlight: "save" });
      expect(shot).toStrictEqual({
        ...plain,
        bookmark: { game, at, read: highlightId({ kind: "shot", at }) },
      });
      expect(save).toStrictEqual({
        ...plain,
        bookmark: { game, at, read: highlightId({ kind: "save", at }) },
      });
      expect(save.bookmark?.read).not.toBe(shot.bookmark?.read);
    }
  });

  it("restores the exact replay position after switching focus and opening a nested drill", () => {
    const { personal, team } = fixture();
    const source = honeEntry({
      section: "replays",
      game: "original",
      replay: "2.3",
    });
    const bookmark: ReplayReturn = {
      game: "chosen",
      at: 37.123456,
      read: "decision",
      eventFilter: "coach",
      chart: { mode: "line", selection: 0 },
    };
    const focus = honeHistory([source], {
      page: "focus",
      detail: team.id,
      fromReplay: bookmark,
    });
    const chosen = honeHistory(focus, { choose: personal.id });
    const { i, detail } = personal.lesson.ice;
    const drill = honeHistory(chosen, { page: i, detail });
    expect(drill.at(-1)).toEqual({ page: 0, detail: "2s" });
    const back = honeHistory(drill, "back");
    expect(back.at(-1)).toStrictEqual({ page: "focus", detail: personal.id });
    expect(focus.at(-1)).toStrictEqual({ page: "focus", detail: team.id });
    expect(honeHistory(back, "back")).toStrictEqual([
      { ...source, game: bookmark.game, at: 37.123456, bookmark },
    ]);
    expect(source.game).toBe("original");
    expect(honeHistory(drill, "hub")).toEqual([]);
  });

  it("restores jersey zero and the first shift without losing the dated scrimmage list", () => {
    const game = "2030-01-06";
    const list = honeEntry({ section: "scrimmages", game, detail: "0" });
    const film: Visit = {
      page: "scrimmages",
      game,
      detail: "0",
      playerView: true,
    };
    const replay = honeHistory([list], { ...film, at: 0 });
    const mark = {
      game,
      at: 7.000003,
      start: 0,
      step: 0,
      playIndex: 0,
      shift: 0,
    };
    const focused = honeHistory(replay, {
      page: "focus",
      detail: "first",
      fromReplay: mark,
    });
    const nested = honeHistory(focused, { page: 1, detail: "3s" });
    const back = honeHistory(honeHistory(nested, "back"), "back");
    expect(back).toStrictEqual([
      list,
      { ...film, at: mark.at, bookmark: mark },
    ]);
    expect(honeHistory(back, "back")).toStrictEqual([list]);
  });

  it("returns to the exact report and its controls without starting a clip", () => {
    const { personal } = fixture();
    const source = learningVisit({ kind: "report", game: last.id });
    expect(source).toStrictEqual({ page: "review", game: last.id });
    const fromReview: ReviewReturn = {
      scope: "mine",
      history: [{ page: { name: "review", game: last.id }, top: 110 }],
      current: {
        page: { name: "film", subject: mine, key: "onTime", game: last.id },
        top: 427.5,
        focus: 0,
      },
    };
    const focus = honeHistory([source], {
      page: "focus",
      detail: personal.id,
      fromReview,
    });
    const drill = honeHistory(focus, { page: 0, detail: "2s" });
    expect(honeHistory(drill, "back")).toStrictEqual([
      { ...source, resume: fromReview },
      { page: "focus", detail: personal.id },
    ]);
    const restored = honeHistory(focus, "back");
    expect(restored).toStrictEqual([{ ...source, resume: fromReview }]);
    expect(honeHistory(restored, { choose: "another" })).toBe(restored);
    expect(honeHistory(honeHistory(restored, "hub"), "review")).toEqual([
      { page: "review" },
    ]);
  });
});

describe("Choosing a training focus", () => {
  it("prefers an eligible private cue, then the team choice, then ordinary prep", () => {
    const { data, learning, personal, team } = fixture();
    for (const [staff, card] of [
      [false, personal],
      [true, team],
    ] as const) {
      expect(currentFocus(data, staff)).toEqual({
        card,
        focus: staff ? learning.team : learning.personal,
        shared: staff,
      });
      const selection = choices(data, staff);
      const { ice, cue } = card.lesson;
      expect(selection.coach).toEqual({
        page: "focus",
        study: card,
        drill: ice.i,
        detail: ice.detail,
        cue,
      });
      expect(selection.paired).toBe(true);
      expect(setupCode(required(selection.lead).x)).toBe(ice.detail);
    }
    learning.cards = [team];
    expect(currentFocus(data, false)?.card).toBe(team);
    learning.cards = [];
    expect(currentFocus(data, false)).toBeUndefined();
    expect(assignment(data, false)).toMatchObject({
      page: "prep",
      example: { subject: mine },
    });
    expect(assignment(data, true)).toMatchObject({
      page: "prep",
      example: { subject: scout },
    });
  });

  it("switches to the in-net counter for a goalie and back to skater practice for a scrimmage", () => {
    const { data, learning, personal, goalie } = fixture();
    learning.team = pin(goalie);
    data.next = { ...next, spot: "Backup goalie", role: "goalie" };
    const selection = choices(data, false);
    expect(currentFocus(data, false)).toMatchObject({
      card: goalie,
      shared: true,
    });
    expect(selection).toMatchObject({
      paired: true,
      coach: { page: "focus", drill: 7, detail: "3g", study: goalie },
    });
    expect(setupCode(required(selection.lead).x)).toBe("3g");
    expect(gameFocus(data, false, next.id)).toEqual([
      {
        name: "Goalie focus",
        title: goalie.title,
        cue: goalie.lesson.cue,
        detail: "team",
      },
    ]);
    data.next = { ...data.next, kind: "scrimmage", id: "skate", opponent: "" };
    learning.cards = opportunities(data, false, []);
    delete learning.team;
    expect(assignment(data, false)?.study?.id).toBe(personal.id);
    expect(gameFocus(data, false, next.id)).toEqual([]);
    expect(gameFocus(data, false, "skate").map((x) => x.detail)).toEqual([
      personal.id,
    ]);
  });

  it("offers a replay as a teaching example without choosing a player or game focus", () => {
    const { data, learning } = fixture();
    data.next = data.last = null;
    delete data.evidence;
    delete learning.team;
    delete learning.personal;
    const book = {
      source: "game-reel",
      game: last.id,
      startsAt: last.startsAt,
      edition: 1,
      title: last.title,
      plays: [],
      highlights: [
        { kind: "pass" as const, at: 4, before: 1, after: 7 },
        { kind: "shot" as const, at: 11, before: 8, after: 12 },
      ],
    };
    learning.cards = opportunities(data, false, [book]);
    const card = required(learning.cards[0]);
    expect(card.kind).toBe("pass");
    const { i, count, net, detail } = card.lesson.ice;
    for (const staff of [false, true]) {
      expect(choices(data, staff)).toMatchObject({
        paired: true,
        coach: { suggested: true, study: card, drill: i, detail },
      });
      expect(currentFocus(data, staff)).toBeUndefined();
      expect(focusView(data, staff, card.id).selected?.scope).toBe("example");
    }
    const completion = {
      id: "solo",
      drills: [i],
      people: count,
      goalie: net,
      minutes: 6,
      at: last.startsAt + 12,
    };
    data.practice.log = [
      { ...completion, at: last.startsAt - 1 },
      { ...completion, people: count === 2 ? 1 : 2 },
    ];
    expect(opportunities(data, false, [book])[0]?.kind).toBe("pass");
    data.practice.log = [completion];
    learning.cards = opportunities(data, false, [book]);
    expect(assignment(data, false)?.study?.kind).toBe("shot");
    expect(opportunities(data, true, [book])[0]?.kind).toBe("pass");
    learning.personal = pin(card);
    expect(assignment(data, false)).toMatchObject({ study: card });
    expect(assignment(data, false)?.suggested).toBeUndefined();
    data.next = { ...next, spot: "Goalie", role: "goalie" };
    expect(assignment(data, false)).toMatchObject({
      study: { kind: "shot", role: "goalie" },
      detail: "2g",
      suggested: true,
    });
    learning.cards = [card];
    expect(assignment(data, false)).toBeUndefined();
    data.next = null;
    data.plus = false;
    expect(assignment(data, false)).toBeUndefined();
  });

  it("uses the chosen goalie highlight only while preparing to play in net", () => {
    const { data, learning, team } = fixture();
    const marker = { kind: "save", before: 10, at: 11.75, after: 14 } as const;
    learning.cards = opportunities(data, false, [
      {
        source: "game-reel",
        game: last.id,
        startsAt: last.startsAt,
        edition: 1,
        title: last.title,
        plays: [],
        highlights: [marker],
      },
    ]);
    const save = required(
      learning.cards.find(
        (c) => c.source === "highlight" && c.role === "goalie",
      ),
    );
    learning.personal = pin(save);
    data.next = { ...next, spot: "Goalie" };
    const selected = required(assignment(data, false)?.study);
    expect(selected).toBe(save);
    const sample = required(selected.samples[0]);
    expect(sample.count).toBeUndefined();
    expect(learningVisit(required(sample.jump))).toStrictEqual({
      page: "replays",
      game: "game-reel",
      at: marker.at,
      bookmark: { game: "game-reel", at: marker.at, read: highlightId(marker) },
    });
    data.next = { ...next };
    expect(currentFocus(data, false)?.card.id).toBe(team.id);
  });

  it("keeps the player's chosen setup separate from an incompatible pinned exercise", () => {
    const { data, personal } = fixture();
    data.practice.plan = {
      people: 1,
      goalie: false,
      minutes: 24,
      basics: false,
      small: false,
      participants: [],
      drills: [0, 14],
    };
    const saved = structuredClone(data.practice.plan);
    const selected = choices(data, false);
    expect(selected.coach?.study).toBe(personal);
    expect(selected.coach?.detail).toBe("2s");
    expect(setupCode(required(selected.lead).x)).toBe("1s");
    expect(selected.paired).toBe(false);
    expect(data.practice.plan).toEqual(saved);
  });

  it("ignores an old team pin when the upcoming game disappears", () => {
    const { data } = fixture();
    data.next = null;
    expect(focusView(data, true, "team").selected).toBeUndefined();
    expect(currentFocus(data, true)).toBeUndefined();
    expect(assignment(data, true)?.page).toBe("review");
  });
});

describe("Game focus links", () => {
  function open(data: HoneData, staff: boolean, detail: string) {
    const entry = honeEntry({
      section: "focus",
      detail,
      player: "old-player",
      game: "old-game",
      replay: "11",
    });
    expect(entry).toStrictEqual({ page: "focus", detail });
    return focusView(data, staff, entry.detail).selected;
  }

  it("routes the real game card to the selected focus without old player, game or replay parameters", () => {
    const { data, learning, personal, team } = fixture();
    learning.recap = { card: team, focus: pin(team) };
    query.mockReturnValue({
      data: { ...data, guildId: "server" },
      isFetchedAfterMount: true,
    });
    for (const [staff, game, focus, detail] of [
      [false, next.id, learning.personal, personal.id],
      [true, next.id, learning.team, "team"],
      [false, last.id, learning.recap.focus, "recap"],
    ] as const) {
      links.length = 0;
      renderToStaticMarkup(
        <HoneFooter staff={staff} team={data.team} game={game} />,
      );
      const destinations = links.filter((link) => link.section === "focus");
      expect(destinations).toEqual([
        { guild: "server", team: data.team, section: "focus", detail },
      ]);
      const entry = honeEntry(required(destinations[0]));
      expect(entry).toStrictEqual({ page: "focus", detail });
      expect(focusView(data, staff, entry.detail).selected?.focus).toBe(focus);
    }
  });

  it("separates the next game from personal progress and the previous team recap", () => {
    const { data, learning, personal, team, counter } = fixture();
    const latest = required(personal.samples[0]);
    const earlier = {
      ...latest,
      game: "earlier",
      startsAt: latest.startsAt - 86400,
      jump: undefined,
    };
    personal.samples.push(earlier);
    learning.personal = {
      id: personal.id,
      since: earlier.startsAt + 7200,
      baseline: earlier,
      latest,
    };
    learning.recap = { card: counter, focus: pin(counter) };
    const upcoming = {
      name: "Game focus",
      title: team.title,
      cue: team.lesson.cue,
      detail: "team",
    };
    const recap = {
      name: "Game focus",
      title: counter.title,
      cue: counter.lesson.cue,
      detail: "recap",
    };
    expect(gameFocus(data, false, next.id)).toEqual([
      {
        name: "My focus",
        title: personal.title,
        cue: personal.lesson.cue,
        detail: personal.id,
      },
      upcoming,
    ]);
    expect(gameFocus(data, false, last.id)).toEqual([
      {
        name: "My progress",
        title: personal.title,
        cue: personal.lesson.check,
        detail: personal.id,
      },
      recap,
    ]);
    expect(gameFocus(data, true, next.id)).toEqual([upcoming]);
    expect(gameFocus(data, true, last.id)).toEqual([recap]);
    expect(open(data, false, personal.id)?.focus).toBe(learning.personal);
    expect(open(data, true, personal.id)).toBeUndefined();
    for (const staff of [true, false]) {
      expect(open(data, staff, upcoming.detail)?.focus).toBe(learning.team);
      expect(open(data, staff, recap.detail)?.focus).toBe(learning.recap.focus);
      expect(gameFocus(data, staff, earlier.game)).toEqual([]);
      expect(gameFocus(data, staff, "unrelated")).toEqual([]);
    }
    data.next = { ...next, id: "replacement", opponent: "another" };
    delete learning.team;
    expect(gameFocus(data, false, next.id)).toEqual([]);
    expect(gameFocus(data, true, "replacement")).toEqual([]);
    expect(open(data, true, "team")).toBeUndefined();
    delete learning.recap;
    expect(open(data, false, "recap")).toBeUndefined();
  });

  it("keeps the private copy of a shared decision separate without duplicating the cue", () => {
    const { data, learning, team } = fixture();
    learning.personal = { ...pin(team), practice: { ice: 1, away: 3 } };
    const member = gameFocus(data, false, next.id);
    const staff = gameFocus(data, true, next.id);
    expect(member.map((x) => x.detail)).toEqual([team.id]);
    expect(staff.map((x) => x.detail)).toEqual(["team"]);
    expect(open(data, false, team.id)?.scope).toBe("personal");
    expect(open(data, false, "team")?.focus?.practice).toBeUndefined();
    expect(currentFocus(data, true)?.focus).toBe(learning.team);
    expect(currentFocus(data, false)?.shared).toBe(false);
  });
});

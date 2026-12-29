import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  currentFocus,
  gameFocus,
} from "../../../../src/team/coaching/focus-cues";
import type {
  Learning,
  LearningSample,
  Opportunity,
} from "../../../../src/team/coaching/learning-types";
import {
  highlightLesson,
  topicLesson,
} from "../../../../src/team/coaching/lessons";
import { unitOf } from "../../../../src/team/coaching/reads";
import { topics } from "../../../../src/team/coaching/topics";
import type { HoneData } from "../../../../src/team/coaching/view";
import { exerciseIds } from "../../../../src/training/away/catalog";
import { exercise } from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { FilmFocus } from "./index";
import { confirmed, examples, focusView, rows } from "./model";

vi.mock("../../../offline/signal", () => ({
  useSignal: () => ({ on: true }),
}));
// The pictures and the player are the film's own.
vi.mock("./moments", () => ({
  ChosenPlay: () => null,
  Still: () => null,
  moments: () => [],
}));
vi.mock("./focus.css?url", () => ({ default: "/focus.css" }));
vi.mock("../review/frame.css?url", () => ({ default: "/frame.css" }));
vi.mock("../find.css?url", () => ({ default: "/find.css" }));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../practice/practice.css?url", () => ({ default: "/practice.css" }));

const at = Date.parse("2030-01-06T17:00:00-08:00") / 1000;
const week = 7 * 86400;

function sample(day: number, hits: number): LearningSample {
  const game = `match-${day}`;
  const clip = { kind: "clip", subject: "team", key: "touch", game } as const;
  return {
    game,
    title: day ? "Orcas" : "Rays",
    startsAt: at + day * week,
    count: { hits, seen: 4, unclear: day ? 0 : 2 },
    jump: { ...clip, matched: false, watch: `film-${day}`, at: 37.875 },
    other: { ...clip, matched: true, watch: `contrast-${day}`, at: 0 },
  };
}
const baseline = sample(0, 1),
  latest = sample(1, 3);
const topic = topics.touch;
function required<T>(x: T | null | undefined): T {
  if (x == null) throw Error("Missing lesson");
  return x;
}
const team: Opportunity = {
  id: "first",
  source: "team",
  role: "skater",
  key: "touch",
  title: topic.name,
  samples: [latest, baseline, sample(-1, 0)],
  lesson: required(topicLesson("touch")),
};
const highlight: Opportunity = {
  id: "goal",
  source: "highlight",
  role: "goalie",
  kind: "goal",
  title: "Goal on video",
  lesson: required(highlightLesson("goal", true)),
  samples: [
    {
      game: "other",
      title: "Ice",
      startsAt: at,
      shift: 4,
      jump: { kind: "replay", id: "reel", at: 0, play: 0, step: 0 },
    },
  ],
};
const report: Opportunity = {
  id: "report",
  source: "report",
  role: "skater",
  title: "History",
  lesson: team.lesson,
  samples: [
    {
      game: "scrimmage",
      startsAt: at,
      title: "Scrimmage",
      fact: "Private history",
      jump: { kind: "report", game: "scrimmage" },
    },
  ],
};
const focus = { id: team.id, since: at + 1, baseline, latest };
const personal = { ...focus, practice: { ice: 1, away: 3 } };
const schedule = {
  id: "next",
  title: "Falcons",
  kind: "game",
  startsAt: at + 2 * week,
  endsAt: at + 2 * week + 3600,
  opponent: "them",
  spot: null,
  unit: [],
  official: null,
};
function data(extra: Partial<Learning> = {}): HoneData {
  return {
    team: "club",
    name: "Arctic",
    now: at + week + 5000,
    hone: true,
    plus: true,
    next: schedule,
    last: {
      ...schedule,
      id: "previous",
      title: "Orcas",
      startsAt: latest.startsAt,
      endsAt: latest.startsAt + 3600,
    },
    practice: {
      self: { id: "me", name: "Dolo" },
      favorites: [],
      roster: [],
      shared: [],
      plan: null,
      log: [],
      priorities: [],
      revision: 1,
    },
    learning: {
      version: "initial",
      cards: [highlight, team, report],
      ...extra,
    },
  };
}
function render(
  input: HoneData,
  staff = false,
  detail?: string,
  busy = false,
  recording?: string,
) {
  const action = vi.fn();
  const html = renderToStaticMarkup(
    <FilmFocus
      data={input}
      staff={staff}
      detail={detail}
      recording={recording}
      busy={busy}
      save={action}
      jump={action}
      start={action}
      go={action}
      choose={action}
      onBack={action}
    />,
  );
  expect(action).not.toHaveBeenCalled();
  return html;
}

const words = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Film focus", () => {
  it("opens the dated Discord example without substituting another game when it disappears", () => {
    for (const staff of [true, false]) {
      const html = render(data(), staff, team.id, false, baseline.game);
      expect(html).toContain("Selected recording");
      expect(html).toContain("Sun Jan 6");
      const missing = render(data(), staff, team.id, false, "other");
      expect(words(missing)).toContain("Example not found");
      expect(missing).not.toMatch(/Watch 0:37|Set my focus|Set game focus/);
    }
  });

  it("defaults to the private selection and keeps a game choice on the same lesson separate", () => {
    const input = data({
      personal,
      team: { ...focus, baseline: latest, latest: undefined },
    });
    expect(focusView(input, false).selected?.focus).toBe(personal);
    const mine = render(input);
    expect(mine).toContain("My focus");
    expect(mine).toContain("Clear focus");
    expect(mine).toContain("Baseline, Rays");
    expect(mine).toContain("Follow-up, Orcas");
    expect(mine).toContain("1 OnIce session");
    expect(mine).toContain("3 TrainAway workouts");
    const shared = render(input, false, "team");
    expect(shared).toContain("Baseline, Orcas");
    expect(shared).toContain("No comparable follow-up yet.");
    expect(shared).not.toMatch(
      /Private practice|1 OnIce session|3 TrainAway workouts|Clear focus|Set my focus/,
    );
    expect(render(input, true)).toContain("Game focus");
    expect(render(input, true)).not.toContain("Private practice");
  });

  it("uses the existing game cue before the first example and lets players keep their own copy", () => {
    const input = data({ team: focus });
    expect(focusView(input, false).selected?.scope).toBe("team");
    expect(focusView(input, false).change).toEqual({
      action: "focus",
      id: team.id,
      version: "initial",
    });
    expect(focusView(input, true).change).toEqual({
      action: "focus",
      id: null,
      version: "initial",
    });
    expect(render(input)).toContain("Set my focus");
    expect(render(input, true)).toContain("Clear focus");
  });

  it("shows the exact observed outcome and opportunity separately, including unclear reads and zero clocks", () => {
    const html = render(data({ personal }));
    for (const text of [
      topic.observed,
      `1 of 4 ${unitOf("touch", 4)}`,
      `3 of 4 ${unitOf("touch", 4)}`,
      "Watch 0:37, Improve",
      "Compare 0:00, Repeat",
      "Sun Jan 6",
      "Watch 0:37",
      "Compare 0:00",
      team.lesson.cue,
      team.lesson.check,
    ])
      expect(html).toContain(text);
    expect(html).not.toMatch(
      /0 unclear|improved|rating|% better|<video|film-1|initial/,
    );
    expect(html).toContain("Other recordings (1)");
  });

  it("keeps solo rehearsal, assigned setup and completions distinct", () => {
    const lesson = required(topicLesson("reset"));
    const start = required(lesson.start);
    const card: Opportunity = { ...team, role: "goalie", key: "reset", lesson };
    const html = render(
      data({
        cards: [card],
        personal: { ...personal, practice: { ice: 2, solo: 1, away: 0 } },
      }),
    );
    expect(html).toContain(required(previewDrill(start.i, start)).title);
    expect(html).toContain(
      required(previewDrill(lesson.ice.i, lesson.ice)).title,
    );
    expect(html).toContain("Practice solo");
    expect(html).toContain("2 OnIce sessions");
    expect(html).toContain("1 solo rehearsal");
  });

  it("does not promote a historical clip or another date to a follow-up", () => {
    const selected = required(
      focusView(data({ personal: { ...personal, latest: undefined } }), false)
        .selected,
    );
    expect(rows(selected).main).toEqual([
      { sample: baseline, label: "Baseline" },
    ]);
    expect(rows(selected, latest.game).main[1]).toEqual({
      sample: latest,
      label: "Selected recording",
    });
    const fresh = required(focusView(data(), false, team.id).selected);
    expect(rows(fresh, baseline.game).main.map((x) => x.sample)).toEqual([
      latest,
      baseline,
    ]);
    expect(rows(fresh, latest.game).main).toHaveLength(1);
  });

  it.each(["offside", "scout1"] as const)(
    "keeps the last playable %s example beside the newer zero count",
    (key) => {
      const newest: LearningSample = {
        ...sample(2, 0),
        title: "Blades",
        jump: undefined,
        other: undefined,
      };
      const clip: LearningSample = {
        ...latest,
        jump: {
          kind: "clip",
          subject: key === "offside" ? "team" : "scout",
          opponent: key === "offside" ? undefined : "them",
          key,
          game: latest.game,
          watch: "earlier",
          at: 71,
        },
        other: undefined,
      };
      const earlier = {
        ...clip,
        jump: {
          kind: "clip",
          subject: key === "offside" ? "team" : "scout",
          opponent: key === "offside" ? undefined : "them",
          key,
          game: baseline.game,
          watch: "old",
          at: 31,
        } as const,
        game: baseline.game,
        startsAt: baseline.startsAt,
        title: "Rays",
      };
      const card: Opportunity = {
        ...team,
        source: key === "offside" ? "team" : "opponent",
        key,
        title: topics[key].name,
        lesson: required(topicLesson(key)),
        samples: [newest, clip, earlier],
      };
      const fresh = rows({ card, scope: "example" });
      expect(fresh.main).toEqual([
        { sample: newest, label: "Latest" },
        { sample: clip, label: "Latest clip" },
      ]);
      expect(fresh.history).toEqual([earlier]);
      const saved = { ...focus, baseline: earlier, latest: newest };
      const input = data({ cards: [card], team: saved });
      const selected = required(focusView(input, true, "team").selected);
      expect(rows(selected, clip.game).main.map((r) => r.sample)).toEqual([
        earlier,
        newest,
        clip,
      ]);
      const displayed = render(input, true, "team").split("<details")[0] ?? "";
      expect(displayed).toContain("0 of 4");
      expect(displayed).toContain("Follow-up, Blades");
      expect(displayed).toContain("Sun Jan 20");
      expect(displayed).toContain("Latest clip, Orcas");
      expect(displayed).toContain("Sun Jan 13");
      expect(displayed).toContain("Watch 1:11");
      const pinned = { ...saved, baseline: newest, latest: undefined };
      expect(
        rows({ ...selected, focus: pinned }).main.map((r) => r.sample),
      ).toEqual([newest, clip]);
      const same = { ...saved, baseline: clip };
      expect(rows({ ...selected, focus: same }, clip.game).main).toEqual([
        { sample: clip, label: "Baseline" },
        { sample: newest, label: "Follow-up" },
      ]);
    },
  );

  it("treats an uncounted video moment as a practice prompt at its own role and setup", () => {
    const html = render(data());
    const { ice, away } = highlight.lesson;
    const drill = required(previewDrill(ice.i, ice));
    const move = required(exercise(required(exerciseIds[away])));
    expect(html).toContain("During reported shift 4");
    expect(html).toContain("In net");
    expect(html).toContain("Watch 0:00");
    expect(html).toContain(drill.title);
    expect(html).toContain("Start drill");
    expect(html).toContain(`TrainAway, ${move.title}`);
    expect(html).not.toMatch(/Reviewed |unclear|Follow-up|Private practice/);
    expect(render(data(), true)).not.toContain("reported shift");
  });

  it("keeps a game’s goalie example and recap available without sharing it for a scrimmage", () => {
    const pin = {
      id: highlight.id,
      since: at,
      baseline: required(highlight.samples[0]),
    };
    const input = data({ recap: { card: highlight, focus: pin } });
    const pending = required(focusView(input, true, highlight.id).change);
    input.next = {
      ...schedule,
      kind: "scrimmage",
      opponent: "",
      title: "Scrimmage",
    };
    required(input.learning).team = pin;
    const view = focusView(input, true, highlight.id);
    expect(view.selected?.scope).toBe("example");
    expect(view.change).toBeUndefined();
    expect(confirmed(pending, view.change)).toBeUndefined();
    const html = render(input, true, highlight.id);
    expect(html).toContain("Start ");
    expect(html).not.toMatch(/TrainAway|Practice solo|Workout,/);
    expect(html).not.toMatch(/Team focus|Set game focus|Clear focus|Scrimmage/);
    for (const staff of [true, false]) {
      expect(focusView(input, staff, "team").selected).toBeUndefined();
      expect(currentFocus(input, staff)).toBeUndefined();
      expect(gameFocus(input, staff, "next")).toEqual([]);
      expect(gameFocus(input, staff, "previous")).toMatchObject([
        { name: "Goalie focus", detail: "recap" },
      ]);
      expect(focusView(input, staff, "recap").selected?.focus).toBe(pin);
    }
    expect(render(input, false, highlight.id)).toContain("Set my focus");
    expect(render(input, true, team.id)).toContain("Set game focus");
  });

  it("shows private chart evidence only on the personal side", () => {
    const html = render(data(), false, report.id);
    expect(html).toContain("Private history");
    expect(html).toContain("Open report");
    const privateCard: Opportunity = { ...team, source: "personal" };
    const input = data({ cards: [report, privateCard], personal });
    expect(focusView(input, true).cards).toEqual([]);
    expect(render(input, true)).not.toMatch(
      /Private history|Open report|Wall receptions|Set game focus/,
    );
    expect(
      render({ ...input, practice: { ...input.practice, self: null } }),
    ).not.toContain("Private history");
  });

  it("keeps a previous opponent recap readable when it is no longer a current card, without writes", () => {
    const input = data({ cards: [], recap: { card: team, focus } });
    expect(render(input, true, "recap")).toContain("Follow-up, Orcas");
    expect(render(input)).toContain("Baseline, Rays");
    expect(render(input)).not.toMatch(
      /Clear focus|Set my focus|Browse examples/,
    );
    expect(focusView(input, true, "recap").change).toBeUndefined();
    expect(focusView(input, true, team.id).selected?.scope).toBe("recap");
    expect(focusView(input, true, team.id).change).toBeUndefined();
    expect(focusView(input, true, "gone").selected).toBeUndefined();
    expect(
      focusView(
        data({ recap: { card: report, focus: { ...focus, id: report.id } } }),
        true,
      ).recap,
    ).toBeUndefined();
  });

  it("does not substitute an unrelated action for a missing or revoked link", () => {
    for (const detail of ["team", "recap", "gone"]) {
      const html = render(data(), false, detail);
      expect(words(html)).toContain("Example not found");
      expect(html).not.toMatch(/Set my focus|Watch |TrainAway/);
    }
    for (const change of [{ hone: false }, { plus: false }])
      expect(render({ ...data({ personal }), ...change })).toBe("");
  });

  it("denies edits without the current scope and never relabels a busy control", () => {
    const base = data();
    for (const input of [
      data({ version: undefined }),
      { ...base, practice: { ...base.practice, self: null } },
      { ...base, next: null },
      { ...base, next: { ...schedule, kind: "practice" } },
    ])
      expect(render(input, true)).not.toContain("Set game focus");
    expect(render(data({ version: undefined }))).not.toContain("Set my focus");
    expect(render(base, true, undefined, true)).toMatch(
      /<button[^>]*disabled[^>]*>(<svg.*?<\/svg>)? ?(<!-- -->)?Set game focus/,
    );
    expect(
      focusView(data({ cards: [{ ...report, samples: [] }, team] }), false)
        .selected?.card,
    ).toBe(team);
  });

  it("confirms only the exact original action and version, including removal", () => {
    const input = data({ team: focus });
    for (const card of [team, highlight]) {
      const change = required(focusView(input, true, card.id).change);
      expect(confirmed(change, { ...change })).toBe(change);
      expect(
        confirmed(change, { ...change, version: "replacement" }),
      ).toBeUndefined();
      expect(confirmed(change, { ...change, id: "different" })).toBeUndefined();
      expect(confirmed(change)).toBeUndefined();
    }
  });

  it("narrows a large list by source, role, moment, date, and words across the cue and recording", () => {
    const cards = Array.from({ length: 104 }, (_, i) => ({
      ...highlight,
      id: String(i),
      samples: [
        {
          game: `g${i}`,
          title: "Lakers",
          startsAt: at + i * week,
          jump: { kind: "replay" as const, id: "f", at: i },
        },
      ],
    }));
    expect(
      examples(cards, {
        kind: "Goal on video",
        source: "highlight",
        role: "goalie",
      }),
    ).toHaveLength(104);
    expect(
      examples(cards, { query: "lakers 1:43", recording: "g103" }),
    ).toEqual([cards[103]]);
    expect(
      examples(cards, { query: "lakers 1:43", role: "skater" }),
    ).toHaveLength(0);
    expect(
      examples([team], {
        source: "team",
        recording: baseline.game,
        query: "rays WALL",
      }),
    ).toEqual([team]);
    expect(
      examples([team], { recording: baseline.game, query: "orcas" }),
    ).toHaveLength(0);
  });
});

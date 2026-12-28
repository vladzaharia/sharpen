import type { MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Action, Button } from "../../../packages/ui/src";
import { decisions } from "../../../src/team/coaching/learning-options";
import { goalieCounters } from "../../../src/team/coaching/reads";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../src/team/coaching/topics";
import type { HoneGame } from "../../../src/team/coaching/view";
import { MyPrep } from "./prep-mine";
import { answerTo, clipsOf, countOf, matesOf, mineOf } from "./prep-mine-words";
import type { Surface } from "./review/model";

vi.mock("../../../packages/ui/src", async (original) => {
  const ui = await original<typeof import("../../../packages/ui/src")>();
  return { ...ui, Button: vi.fn(ui.Button), Action: vi.fn(ui.Action) };
});
vi.mock("../../shell/stage", async (actual) => ({
  ...(await actual<typeof import("../../shell/stage")>()),
  useTop: vi.fn(),
}));
vi.mock("./drill-page.css?url", () => ({ default: "/drill-page.css" }));
vi.mock("./prep-mine.css?url", () => ({ default: "/prep-mine.css" }));
vi.mock("./prep.css?url", () => ({ default: "/prep.css" }));
vi.mock("./lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("./replay/rink.css?url", () => ({ default: "/rink.css" }));
vi.mock("./replay/answer.css?url", () => ({ default: "/answer.css" }));
vi.mock("./film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("./film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("./replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("./film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("./film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("./film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("./film/gap.css?url", () => ({ default: "/gap.css" }));
vi.mock("./film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./film/moments.css?url", () => ({ default: "/moments.css" }));
vi.mock("../../shell/side.css?url", () => ({ default: "/side.css" }));

const now = 1800000000;
const self = { id: "self", name: "Wu", number: "0" };

function read(key: Metric, at = 37): Finding {
  const count = { hits: 2, seen: 3, unclear: 1 };
  return {
    key,
    ...count,
    games: [
      {
        ...count,
        id: "past",
        title: "Visitors",
        at: now - 86400,
        clips: [
          { id: `play-${key}`, angle: "rink", at, matched: true, score: 92 },
        ],
      },
    ],
  };
}

function fixture(
  group: Finding[],
  personal: Finding[] = [],
  role: HoneGame["role"] = "skater",
) {
  const next: HoneGame = {
    id: "next",
    startsAt: now + 3600,
    endsAt: now + 7200,
    title: "Orcas",
    kind: "playoff",
    opponent: "orca",
    spot: null,
    official: null,
    role,
    unit: [
      { ...self, position: "Center", self: true },
      { number: "3", name: "Dolo", position: "Left wing", self: false },
    ],
  };
  const side = {
    id: "orca",
    name: "Orcas",
    played: 4,
    last: now - 86400,
    findings: [read("scout11", 277), ...group],
    group,
  };
  return {
    data: {
      now,
      next,
      last: null,
      team: "our",
      name: "Club",
      hone: true,
      plus: true,
      evidence: {
        personal,
        scouts: [side],
        team: [],
        matchups: [],
        players: [],
      },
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
    },
    staff: false,
    practice: vi.fn(),
    open: vi.fn(),
    learn: vi.fn(),
    report: vi.fn(),
    select: vi.fn(),
  } satisfies Surface;
}

function render(surface: Surface, selected?: Metric, phase?: number) {
  vi.mocked(Button).mockClear();
  vi.mocked(Action).mockClear();
  return renderToStaticMarkup(
    <MyPrep surface={surface} selected={selected} phase={phase} />,
  );
}

function click(name: string) {
  const calls = [
    ...vi.mocked(Button).mock.calls,
    ...vi.mocked(Action).mock.calls,
  ];
  const matches = calls.filter(
    ([props]) =>
      renderToStaticMarkup(props.children)
        .replace(/<[^>]*>/g, "")
        .trim() === name,
  );
  expect(matches, name).toHaveLength(1);
  const props = matches[0]?.[0];
  if (!props?.onClick) throw Error(name);
  props.onClick(
    {} as MouseEvent<HTMLButtonElement> & MouseEvent<HTMLAnchorElement>,
  );
}

const keys = (surface: Surface) =>
  mineOf(surface.data).items.map(({ finding }) => finding.key);

describe("a player's game prep", () => {
  it("puts mine first, then what they do, then my unit", () => {
    const props = fixture(
      [read("scout4"), read("scout1", 0)],
      [read("onTime")],
    );
    expect(keys(props)).toEqual(["onTime", "scout4", "scout1"]);
    const html = render(props);
    expect(html).toMatch(
      /On-time entries.*2 of 3 entries.*Inside pressure.*Wide entries.*My unit/,
    );
    expect(html.match(/>You</g)).toHaveLength(1);
    expect(html).not.toMatch(/Cross-slot passes|unclear|visible/);
    // One thing is open: their habits are names until they are pressed.
    expect(html).not.toContain(topics.scout4.action);
    click("Practice staggered entry");
    expect(props.practice).toHaveBeenCalledOnce();
    expect(render(props, "scout4")).toContain(topics.scout4.action);
  });

  it("shows only the clips that show the habit, and no private one first", () => {
    const lead = read("scout4", 74.8);
    const [game] = lead.games;
    if (!game) throw Error();
    lead.games.push({
      ...game,
      id: "older",
      at: game.at - 86400,
      clips: [{ id: "old", matched: true, at: 11, score: 95, angle: "rink" }],
    });
    const item = mineOf(fixture([lead]).data).items[0];
    if (!item) throw Error();
    const clips = clipsOf(item);
    expect(clips.map((c) => c.game)).toEqual(
      clips.map((c) => c.game).toSorted((a, b) => b.localeCompare(a)),
    );
    expect(clipsOf({ ...item, game: "none" })).toEqual([]);
  });

  it("gives a goalie the goalie's own answer and drill, and no unit", () => {
    const props = fixture(
      [read("scout4"), read("scout3"), read("scout6")],
      [],
      "goalie",
    );
    const html = render(props);
    expect(keys(props)).not.toContain("scout4");
    const [first] = mineOf(props.data).items;
    if (!first) throw Error();
    expect(first.finding.key).toBe("scout3");
    expect(answerTo(first).action).toBe(goalieCounters.scout3?.action);
    expect(html).toContain(goalieCounters.scout3?.action);
    expect(html).not.toContain(topics.scout3.action);
    expect(html).not.toMatch(/Inside pressure|Catch in stride|My unit/);
    click("Practice post to angle");
    expect(props.practice).toHaveBeenCalledWith(7, "3g");
  });

  it("keeps the habit and its count when its clips are gone", () => {
    const lead = read("scout4");
    const html = render(
      fixture([
        { ...lead, games: lead.games.map((g) => ({ ...g, clips: [] })) },
      ]),
    );
    expect(html).toContain("2 of 3 retrievals");
    expect(html).toContain("Examples");
    expect(html).not.toMatch(/Watch \d|<video/);
  });

  it("leads from the focus to its practice, and to the team's cues", () => {
    const lead = read("scout4");
    const props: Surface = fixture([lead], [read("touch")]);
    const [card] = decisions("opponent", lead, "orca");
    const baseline = card?.samples[0];
    if (!card || !baseline) throw Error();
    props.data.learning = {
      cards: [card],
      personal: { id: card.id, since: now, baseline },
    };
    props.data.evidence?.team.push(read("support"));
    expect(render(props)).toContain("Bench cues");
    render(props, "scout4");
    click("Practice from film");
    expect(props.learn).toHaveBeenCalledWith(card.id);
  });

  it("shows nothing of theirs that is not for this game", () => {
    const { data, ...surface } = fixture([read("scout4")]);
    for (const next of [
      { ...data.next, role: null },
      { ...data.next, spot: "Spare" },
      { ...data.next, opponent: "other" },
      { ...data.next, kind: "practice" },
      { ...data.next, kind: "scrimmage" },
    ])
      expect(render({ ...surface, data: { ...data, next } })).not.toContain(
        "Inside pressure",
      );
    expect(
      render({ ...surface, data: { ...data, plus: false } }),
    ).not.toContain("Inside pressure");
  });

  it("states one fact and one way on where there is nothing", () => {
    const props: Surface = { ...fixture([]), visit: vi.fn() };
    if (props.data.evidence) props.data.evidence.scouts = [];
    expect(render(props)).toMatch(/No film.*yet/);
    click("Game replays");
    expect(props.visit).toHaveBeenCalledWith({ page: "replays" });
    props.data.next = null;
    expect(render(props)).toMatch(/No upcoming.*game/);
    click("Game replays");
    expect(render(props, undefined, 2)).toMatch(/No previous.*game/);
  });
});

describe("the words of a player's prep", () => {
  it("says what it counted, never how it was seen", () => {
    for (const key of Object.keys(topics) as Metric[]) {
      const said = countOf(read(key));
      expect(said).toMatch(/^2 of 3 [a-z]/);
      expect(said).not.toMatch(/visible|view|unclear/);
    }
  });

  it("draws a unit only when each place is known and taken once", () => {
    const { next } = fixture([]).data;
    expect(matesOf(next).map((p) => p.spot)).toEqual(["C", "LW"]);
    const [me, wing] = next.unit;
    if (!me || !wing) throw Error();
    expect(matesOf({ ...next, unit: [me] })).toEqual([]);
    expect(matesOf({ ...next, unit: [me, { ...wing, position: "" }] })).toEqual(
      [],
    );
    expect(
      matesOf({ ...next, unit: [me, { ...wing, position: "Center" }] }),
    ).toEqual([]);
  });
});

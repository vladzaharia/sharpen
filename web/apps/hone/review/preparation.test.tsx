import type { MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Button } from "../../../../packages/ui/src";
import { decisions } from "../../../../src/team/coaching/learning-options";
import { goalieCounters } from "../../../../src/team/coaching/reads";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import type { HoneGame } from "../../../../src/team/coaching/view";
import type { Surface } from "./model";
import { Preparation } from "./personal";

vi.mock("../../../../packages/ui/src", async (original) => {
  const ui = await original<typeof import("../../../../packages/ui/src")>();
  return { ...ui, Button: vi.fn(ui.Button) };
});

const now = 1800000000;
const self = { id: "self", name: "Alex", number: "0" };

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
      { number: "17", name: "Sam", position: "Left wing", self: false },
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

function render(surface: Surface) {
  vi.mocked(Button).mockClear();
  return renderToStaticMarkup(<Preparation surface={surface} />);
}

function click(name: string) {
  const matches = vi
    .mocked(Button)
    .mock.calls.filter(
      ([props]) =>
        (props["aria-label"] ??
          renderToStaticMarkup(props.children).replace(/<[^>]*>/g, "")) ===
        name,
    );
  expect(matches, name).toHaveLength(1);
  const props = matches[0]?.[0];
  if (!props?.onClick || props.disabled) throw Error(name);
  props.onClick({} as MouseEvent<HTMLButtonElement>);
}

describe("Stride game prep", () => {
  it("keeps the personal decision first and pairs the leading shared counter with the exact matching film", () => {
    const lead = read("scout4", 74.8);
    const [game] = lead.games;
    if (!game) throw Error();
    lead.games.unshift(
      { ...game, id: "session", session: "practice" },
      { ...game, id: "private", print: { number: 12 } },
      {
        ...game,
        id: "other",
        clips: [
          { id: "miss", matched: false, at: 11, score: 95, angle: "rink" },
        ],
      },
    );
    const props = fixture([lead, read("scout1", 0)], [read("onTime")]);
    const html = render(props);
    expect(html).toMatch(
      /First shift.*Against Orcas.*Inside pressure.*Your unit/,
    );
    expect(html).toContain("Jersey 0, you");
    expect(html).toContain("4 of 6");
    expect(html).toContain(topics.scout4.denom);
    expect(html).toContain("2 games · 2 unclear, excluded");
    expect(html).toContain(topics.scout4.observed);
    expect(html.indexOf(topics.scout4.observed)).toBeLessThan(
      html.indexOf(topics.scout4.action),
    );
    expect(html).toContain(topics.scout4.action);
    expect(html).toContain(topics.scout1.action);
    expect(html).not.toMatch(/Cross-slot passes|Watch 0:11|Watch 4:37|<video/);
    expect(props.open).not.toHaveBeenCalled();
    click("History and examples");
    click("History and examples · Inside pressure");
    click("Watch 1:14 · Inside pressure");
    click("Watch 0:00 · Wide entries");
    const subject = { kind: "scout", id: "orca", group: true, goalie: false };
    expect(props.open.mock.calls).toEqual([
      [{ name: "film", subject: { kind: "personal" }, key: "onTime" }],
      [{ name: "film", subject, key: "scout4" }],
      [
        {
          name: "film",
          subject,
          key: "scout4",
          game: "past",
          watch: "play-scout4",
        },
      ],
      [
        {
          name: "film",
          subject,
          key: "scout1",
          game: "past",
          watch: "play-scout1",
        },
      ],
    ]);
    click("Catch in stride");
    expect(props.practice).toHaveBeenCalledWith(2, "2s");
  });

  it("uses a goalie counter once as the focus and never offers the skater response or setup", () => {
    const props = fixture(
      [read("scout4"), read("scout3"), read("scout6")],
      [],
      "goalie",
    );
    const html = render(props);
    expect(html).toContain(topics.scout3.observed);
    expect(html.split(goalieCounters.scout3?.action ?? "")).toHaveLength(2);
    expect(html).toContain(goalieCounters.scout6?.action);
    expect(html).not.toContain(topics.scout3.action);
    expect(html).not.toContain(topics.scout3.more);
    expect(html).not.toContain(topics.scout6.action);
    expect(html).not.toMatch(
      /Inside pressure|Catch in stride|No confirmed observations/,
    );
    click("Watch 0:37 · Near-post looks");
    expect(props.open).toHaveBeenCalledWith({
      name: "film",
      key: "scout3",
      subject: { kind: "scout", id: "orca", group: true, goalie: true },
      game: "past",
      watch: "play-scout3",
    });
    click("Post to angle");
    expect(props.practice).toHaveBeenCalledWith(7, "3g");
  });

  it("keeps the ranked cue and history after expiry without substituting an unmatched clip", () => {
    const lead = read("scout4");
    for (const g of lead.games) for (const c of g.clips) c.matched = false;
    const props = fixture([lead]);
    for (const html of [
      render(props),
      render(
        fixture([
          { ...lead, games: lead.games.map((g) => ({ ...g, clips: [] })) },
        ]),
      ),
    ]) {
      expect(html).toContain("2 of 3");
      expect(html).toContain(topics.scout4.observed);
      expect(html).toContain("History and examples · Inside pressure");
      expect(html).not.toMatch(/Watch \d|<video/);
    }
  });

  it("keeps a saved response and matching drill once while retaining the opponent film links", () => {
    const lead = read("scout4");
    const props: Surface = fixture([lead], [read("touch")]);
    const [card] = decisions("opponent", lead, "orca");
    const baseline = card?.samples[0];
    if (!card || !baseline) throw Error();
    props.data.learning = {
      cards: [card],
      personal: { id: card.id, since: now, baseline },
    };
    const html = render(props);
    expect(html).toContain("My focus");
    expect(html.split(topics.scout4.action)).toHaveLength(2);
    expect(html.match(/Catch in stride/g)).toHaveLength(1);
    expect(html).toContain(topics.scout4.observed);
    click("Practice from film · Inside pressure");
    expect(props.learn).toHaveBeenCalledWith(card.id);
    click("Watch 0:37 · Inside pressure");
    expect(props.open).toHaveBeenCalledOnce();
  });

  it("keeps the team focus and distinguishes two setups for the same drill", () => {
    const props: Surface = fixture([read("scout7")]);
    props.data.evidence?.team.push(read("support"));
    const html = render(props);
    expect(html).toMatch(/Team cue.*Against Orcas.*Long clears/);
    expect(html).not.toContain("Team cues");
    click("Low outlet");
    click("Low outlet · 2 skaters");
    expect(vi.mocked(props.practice).mock.calls).toEqual([
      [1, "3s"],
      [1, "2s"],
    ]);
  });

  it("does not promote a private, unassigned, unrelated or noncompetitive sample", () => {
    const { data, ...surface } = fixture([read("scout4")]);
    for (const next of [
      { ...data.next, role: null },
      { ...data.next, spot: "Spare" },
      { ...data.next, opponent: "other" },
      { ...data.next, kind: "practice" },
      { ...data.next, kind: "scrimmage" },
    ]) {
      expect(render({ ...surface, data: { ...data, next } })).not.toMatch(
        /Against Orcas|Inside pressure|Watch \d/,
      );
    }
    expect(render(fixture([]))).not.toContain("Cross-slot passes");
    expect(
      render({ ...surface, data: { ...data, plus: false } }),
    ).not.toContain("Inside pressure");
  });
});

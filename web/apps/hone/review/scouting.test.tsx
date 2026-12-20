import { renderToStaticMarkup as render } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { goalieCounters } from "../../../../src/team/coaching/reads";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import { drillFor } from "../training-choice";
import { Match } from "./matchups";
import type { Surface } from "./model";
import { Meeting, Opponent } from "./scouting";
import { Brief, Team } from "./team";

vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("./scouting.css?url", () => ({ default: "" }));

const game = {
  id: "one",
  title: "Seals",
  opponent: "s",
  kind: "game",
  startsAt: 1800000000,
  endsAt: 1800003600,
  spot: null,
  unit: [],
  official: null,
};
function sample(key: Metric, id = "one"): Finding {
  const count = { hits: 2, seen: 3, unclear: 1 };
  return {
    key,
    ...count,
    games: [{ id, title: "Bears", at: game.startsAt, ...count, clips: [] }],
  };
}

function build(keys: Metric[]) {
  const side = {
    id: "s",
    name: "Seals",
    played: 2,
    last: game.startsAt,
    findings: keys.map((key) => sample(key)),
  };
  const team = [sample("press2"), sample("touch")];
  const evidence = {
    team,
    scouts: [side],
    players: [],
    personal: [sample("goalieSet")],
    matchups: [{ ...side, findings: team, units: [] }],
  };
  return {
    data: {
      team: "b",
      name: "Bears",
      now: game.endsAt,
      hone: true,
      plus: true,
      last: game,
      next: { ...game, id: "next", startsAt: game.endsAt + 5000 },
      evidence,
      practice: {
        revision: 1,
        roster: [],
        self: null,
        priorities: [],
        favorites: [],
        plan: null,
        shared: [],
        log: [],
      },
    },
    staff: true,
    practice: vi.fn(),
    open: vi.fn(),
    select: vi.fn(),
    report: vi.fn(),
  } satisfies Surface;
}

describe("Scouting and team adjustments", () => {
  it("keeps every counter and drill with its own read, even across the old fifth-row split", () => {
    const keys: Metric[] = [
      "scout4",
      "scout0",
      "scout1",
      "scout7",
      "scout10",
      "scout11",
      "scout14",
      "scout15",
      "scout2",
      "scout3",
    ];
    const html = render(<Opponent surface={build(keys)} id="s" />);
    const rows = html.match(/<li>[\s\S]*?<\/li>/g) ?? [];
    expect(rows).toHaveLength(keys.length);
    keys.forEach((key, i) => {
      const t = topics[key];
      for (const content of [
        t.name,
        t.observed,
        "2 of 3",
        t.denom,
        "1 unclear, excluded",
        t.action,
        t.more,
        drillFor(key)?.x.title,
      ]) {
        expect(rows[i]).toContain(content);
      }
    });
    expect(html).not.toMatch(/<video|Watch clip|href=""/);
  });
  it("uses compatible drills for every skater counter and only the approved goalie responses", () => {
    for (const key of Object.keys(topics) as Metric[]) {
      if (topics[key].kind === "goalie") continue;
      const field = drillFor(key);
      expect(field?.i).toBe(topics[key].drill);
      if (key === "scout6") expect(field?.detail).toBe("1s");
      else expect(field?.detail).toMatch(/^[23]s$/);
      const keeper = drillFor(key, true);
      expect(keeper?.i).toBe(goalieCounters[key]?.drill);
      if (keeper) expect(keeper.detail).toMatch(/^[123]g$/);
    }
    expect(drillFor("press2")?.detail).toBe("3s");
    expect(drillFor("press1")?.detail).toBe("2s");
    expect(drillFor("scout1", true)?.detail).toBe("1g");
    expect(drillFor("scout6", true)?.detail).toBe("2g");
    expect(drillFor("scout3", true)).toMatchObject({
      detail: "3g",
      x: { title: "Post to angle" },
    });
  });
  it("offers playback only for a matching example from the selected meeting", () => {
    const surface = build(["scout1"]);
    const read = surface.data.evidence.scouts[0]?.findings[0];
    const game = read?.games[0];
    if (!game || !read) throw Error("Missing play");
    const clip = {
      id: "a",
      at: 5,
      matched: true,
      score: 90,
      angle: "rink",
    } as const;
    read.games.unshift({ ...game, id: "other", clips: [clip] });
    game.clips.push({ ...clip, id: "b", matched: false });
    const postgame = () => render(<Brief surface={surface} phase={2} />);
    expect(postgame()).not.toContain("Watch clip");
    game.clips.push({ ...clip, id: "c" });
    expect(postgame()).toContain("Watch clip");
    expect(render(<Brief surface={surface} phase={1} />)).not.toContain(
      "Watch clip",
    );
  });
  it("limits the bench to five team and opponent calls, with the in-net response only when supported", () => {
    const surface = build(["scout4", "scout3", "scout11", "scout1"]);
    const html = render(<Brief surface={surface} phase={1} />);
    expect(html.match(/<li /g)).toHaveLength(5);
    expect(html).toContain(topics.scout4.action);
    expect(html).toContain(goalieCounters.scout3?.action);
    expect(html).not.toMatch(/Set at release|Wide entries|of 3|Watch clip/);
    surface.data.next.kind = "scrimmage";
    expect(render(<Brief surface={surface} />)).not.toMatch(
      /Inside pressure|Scouting|Head to head|Goalie/,
    );
  });
  it("scopes the postgame and head-to-head reports to their meetings and keeps the two clubs separate", () => {
    const surface = build(["scout1"]);
    const side = surface.data.evidence.scouts[0];
    if (!side) throw Error("Missing opponent");
    side.findings.push(sample("scout2", "other"));
    surface.data.evidence.scouts.push({
      ...side,
      id: "c",
      name: "Crows",
      findings: [sample("scout7")],
    });
    const after = render(<Brief surface={surface} phase={2} />);
    const match = render(
      <Match surface={surface} page={{ name: "match", id: side.id }} />,
    );
    const meeting = render(<Meeting surface={surface} game="one" />);
    for (const report of [after, match, meeting]) {
      expect(report).toContain(topics.scout1.action);
      expect(report).not.toContain(topics.scout2.action);
    }
    expect(after).toContain(topics.press2.name);
    expect(after.indexOf(topics.press2.name)).toBeLessThan(
      after.indexOf(topics.scout1.name),
    );
    expect(match).not.toContain(topics.scout7.action);
    expect(meeting).toContain(topics.scout7.action);
    expect(
      render(
        <Match
          surface={surface}
          page={{ name: "match", id: side.id, game: "other" }}
        />,
      ),
    ).toContain("Meeting unavailable");
  });
  it("offers a group target only for available team evidence to staff", () => {
    const surface = build([]);
    const staff = render(<Team surface={surface} game="one" />);
    expect(staff).toContain("Group drill");
    expect(staff).toContain(drillFor("press2")?.x.target);
    expect(
      render(<Team surface={{ ...surface, staff: false }} />),
    ).not.toContain("Group drill");
    expect(render(<Team surface={surface} game="other" />)).not.toContain(
      "Group drill",
    );
  });
});

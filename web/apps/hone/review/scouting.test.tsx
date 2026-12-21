import { renderToStaticMarkup as render } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  benchCall,
  goalieCounters,
  sampleLabel,
} from "../../../../src/team/coaching/reads";
import { keyOf } from "../../../../src/team/coaching/report-key";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import { honeEntry } from "../data";
import { drillFor } from "../training-choice";
import { Film } from "./findings";
import { ReviewSurface } from "./index";
import { Match } from "./matchups";
import { counterFindings, directGames, resolve, type Surface } from "./model";
import { reportLink, retained, tendencies } from "./report-model";
import { Meeting, Opponent } from "./scouting";
import { Brief, Team } from "./team";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("./scouting.css?url", () => ({ default: "" }));
vi.mock("./review.css?url", () => ({ default: "/review.css" }));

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
  it("opens the dated play from Discord before all other decisions, independently of list order", () => {
    const { data } = build(["scout4", "scout5", "scout10", "scout1", "scout3"]);
    const side = data.evidence.scouts[0];
    if (!side) throw Error("Missing opponent");
    const detail = `${keyOf(side.id)}.scout3`;
    const route = { section: "scouting", game: "one", detail };
    expect(honeEntry({ ...route, player: "stale", replay: "37" })).toEqual({
      page: "scouting",
      game: "one",
      detail,
    });
    data.evidence.scouts.unshift({ ...side, id: "another", name: "Sharks" });
    const open = () => reportLink(data, "scouting", detail, "one");
    expect(open()).toMatchObject({
      name: "opponent",
      id: side.id,
      game: "one",
      key: "scout3",
      lead: "scout3",
    });
    const original = side.findings.map((f) => f.key);
    const clip = vi.fn();
    const view = (staff = true) =>
      render(
        <ReviewSurface
          data={data}
          staff={staff}
          start="scouting"
          opponentRef={detail}
          game="one"
          practice={vi.fn()}
          clip={clip}
          onBack={vi.fn()}
          dispute={vi.fn()}
        />,
      );
    const html = view();
    expect(html).toContain("Seals");
    expect(html).not.toContain("Sharks");
    expect(html.indexOf(topics.scout3.name)).toBeLessThan(
      html.indexOf(topics.scout4.name),
    );
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(side.findings.map((f) => f.key)).toEqual(original);
    expect(view(false)).toContain("Review unavailable");
    expect(view(false)).not.toContain("Seals");
    for (const ref of [
      keyOf("missing"),
      `${keyOf(side.id)}.scout15`,
      `${detail}.extra`,
      `${keyOf(side.id)}.press2`,
    ])
      expect(reportLink(data, "scouting", ref, "one")).toEqual({
        name: "opponent",
        id: "",
      });
    expect(reportLink(data, "scouting", detail, "elsewhere")).toEqual({
      name: "opponent",
      id: "",
    });
    data.evidence.scouts.push({ ...side });
    expect(view()).toContain("Scouting report unavailable");
    data.evidence.scouts.pop();
    side.findings.pop();
    expect(view()).toContain("Scouting report unavailable");
    expect(view()).not.toContain(topics.scout4.name);
    Object.assign(data, { plus: false });
    expect(view()).toContain("Review unavailable");
    expect(clip).not.toHaveBeenCalled();
  });

  it("distinguishes zero matches, unclear opportunities and absent games without claiming a counter", () => {
    const surface = build(["scout4", "scout1"]);
    const side = surface.data.evidence.scouts[0];
    const first = side?.findings[0],
      prior = first?.games[0];
    if (!first || !prior || !side) throw Error("Missing play");
    const current = { ...prior, hits: 0 };
    first.games = [
      current,
      { ...prior, id: "prior" },
      { ...prior, id: "unclear", hits: 0, seen: 0, unclear: 4 },
    ];
    Object.assign(first, { seen: 6, unclear: 6 });
    expect(sampleLabel(first)).toBe("2 games");
    expect(tendencies(side, "one").map((f) => f.key)).toEqual([
      "scout1",
      "scout4",
    ]);
    expect(tendencies(side, "one", "scout4")[0]).toMatchObject({
      key: "scout4",
      hits: 0,
      seen: 3,
    });
    const show = (game: string) =>
      render(<Opponent surface={surface} id="s" game={game} />);
    const zero = show("one");
    expect(zero).toContain("0 of 3");
    expect(zero).toContain("No matching plays in this game.");
    expect(zero).not.toContain(topics.scout4.action);
    expect(zero).not.toContain(topics.scout4.observed);
    expect(show("unclear")).toContain("No clear observations in this game.");
    expect(show("unknown")).toContain("Game unavailable");
    expect(
      render(<Opponent surface={surface} id="s" selected="scout15" />),
    ).toContain("Finding unavailable");
    expect(render(<Opponent surface={surface} id="s" />)).toContain(
      "2 games · 6 unclear, excluded",
    );
    const html = render(
      <Film
        surface={surface}
        page={{
          name: "film",
          subject: { kind: "scout", id: "s" },
          game: "one",
          key: "scout4",
        }}
        clip={vi.fn()}
      />,
    );
    expect(html).toContain("No matching plays in this game.");
    expect(html).not.toContain("How to counter");
    expect(html).toContain("Recent games");
  });

  it("counts a clip only once, picks the match over a higher-scored contrast and leaves counts when it expires", () => {
    const surface = build(["scout4", "scout3"]);
    const side = surface.data.evidence.scouts[0];
    const a = side?.findings[0]?.games[0],
      b = side?.findings[1]?.games[0];
    if (!a || !b || !side) throw Error("Missing pair");
    const clip = {
      id: "both",
      at: 164,
      matched: true,
      score: 88,
      angle: "rink",
    } as const;
    a.clips = [
      { ...clip, id: "contrast", at: 180, matched: false, score: 99 },
      clip,
    ];
    b.clips = [clip];
    expect(retained(side.findings)).toBe(2);
    const view = () => render(<Opponent surface={surface} id="s" />);
    expect(view()).toContain("Watch 2:44 · Inside pressure · Seals");
    expect(view()).not.toContain("Watch 3:00");
    a.clips = [];
    b.clips = [];
    expect(retained(side.findings)).toBe(0);
    expect(view()).not.toContain("Watch 2:44");
    expect(view()).toContain("History and examples");
    expect(view()).toContain("2 of 3");
  });

  it("limits direct meetings and film to our schedule even when only the opponent has evidence", () => {
    const surface: Surface = build(["scout4"]);
    const { data } = surface;
    const match = data.evidence?.matchups[0],
      side = data.evidence?.scouts[0];
    if (!match || !side) throw Error("Missing game");
    match.findings = [];
    match.meetings = [{ id: "one", at: game.startsAt, title: "Seals" }];
    side.findings.push(sample("scout3", "other"));
    expect(directGames(match).map((g) => g.id)).toEqual(["one"]);
    expect(counterFindings(data, side.id).map((f) => f.key)).toEqual([
      "scout4",
    ]);
    expect(
      resolve(data, { kind: "scout", id: side.id, direct: true }).findings?.map(
        (f) => f.key,
      ),
    ).toEqual(["scout4"]);
    const detail = keyOf(side.id);
    expect(honeEntry({ section: "matchups", game: "one", detail })).toEqual({
      page: "matchups",
      game: "one",
      detail,
    });
    expect(reportLink(data, "matchups", detail, "one")).toEqual({
      name: "match",
      id: "s",
      game: "one",
    });
    expect(reportLink(data, "matchups", detail, "other")).toEqual({
      name: "match",
      id: "",
    });
    const html = render(
      <Match surface={surface} page={{ name: "match", id: "s" }} />,
    );
    expect(html).toContain("No team observations for this matchup.");
    expect(html).toContain(topics.scout4.action);
    expect(html).not.toContain(topics.scout3.action);
    match.meetings = [];
    expect(counterFindings(data, side.id)).toEqual([]);
  });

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
    expect(html).not.toMatch(/<video|Watch \d+:|href=""/);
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
    expect(postgame()).not.toContain("Watch 0:05");
    game.clips.push({ ...clip, id: "c" });
    expect(postgame()).toContain("Watch 0:05 · Wide entries");
    expect(render(<Brief surface={surface} phase={1} />)).not.toContain(
      "Watch 0:05",
    );
  });
  it("limits the bench to five team and opponent calls, with the in-net response only when supported", () => {
    const surface = build(["scout4", "scout3", "scout11", "scout1"]);
    const html = render(<Brief surface={surface} phase={1} />);
    expect(html.match(/<li /g)).toHaveLength(5);
    expect(html).toContain(benchCall("scout4"));
    expect(html.indexOf("Wing on the puck side")).toBeLessThan(
      html.indexOf("Their inside pressure"),
    );
    expect(html).toContain(goalieCounters.scout3?.action);
    expect(html).not.toMatch(/Set at release|[Ww]ide entries|of 3|Watch \d+:/);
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

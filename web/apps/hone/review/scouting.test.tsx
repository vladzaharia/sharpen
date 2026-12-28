import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
import { Prep } from "../prep";
import { Meeting, Opponent } from "../prep-scout";
import { Match } from "../prep-versus";
import { shownOf } from "../prep-words";
import { drillFor } from "../training-choice";
import { Film } from "./finding";
import { ReviewSurface } from "./index";
import { counterFindings, directGames, resolve, type Surface } from "./model";
import { reportLink, retained, tendencies } from "./report-model";
import { Team } from "./team";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("../lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("../../../shell/stage", async (actual) => ({
  ...(await actual<typeof import("../../../shell/stage")>()),
  useTop: vi.fn(),
}));
vi.mock("../prep.css?url", () => ({ default: "/prep.css" }));
vi.mock("../scout.css?url", () => ({ default: "/scout.css" }));
vi.mock("../prep-mine.css?url", () => ({ default: "/prep-mine.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("../replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("../film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../film/gap.css?url", () => ({ default: "/gap.css" }));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/moments.css?url", () => ({ default: "/moments.css" }));
vi.mock("../replay/rink.css?url", () => ({ default: "/rink.css" }));
vi.mock("../replay/answer.css?url", () => ({ default: "/answer.css" }));
vi.mock("../../../shell/side.css?url", () => ({ default: "/side.css" }));
vi.mock("./review.css?url", () => ({ default: "/review.css" }));
vi.mock("./frame.css?url", () => ({ default: "/frame.css" }));
vi.mock("./finding.css?url", () => ({ default: "/finding.css" }));
vi.mock("./bench.css?url", () => ({ default: "/bench.css" }));

const render = (page: ReactElement) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      {page}
    </QueryClientProvider>,
  );
/** What a page says, without its markup. */
const words = (html: string) => html.replace(/<[^>]+>/g, "");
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
    games: [{ id, title: "Lakers", at: game.startsAt, ...count, clips: [] }],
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
      name: "Lakers",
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
    // The other club is in the choice of opponents alone.
    expect(html.match(/Sharks/g)).toHaveLength(1);
    // Open on the rink and in the list, with its game, and nothing else is.
    const open3 = [
      ...html.matchAll(
        /<button[^>]*aria-(?:pressed|current)="true".*?<\/button>/g,
      ),
    ]
      .map(([button]) => button)
      .filter((button) => !button.includes("ui-chips__chip"));
    expect(open3.map(words)).toEqual([
      "2 of 3",
      topics.scout3.name,
      expect.stringContaining("against us"),
    ]);
    expect(open3[0]).toContain(topics.scout3.name);
    expect(html).toContain(topics.scout3.observed);
    expect(html).not.toContain(topics.scout4.observed);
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
    expect(words(view())).toContain("Scouting report unavailable");
    data.evidence.scouts.pop();
    side.findings.pop();
    expect(words(view())).toContain("Scouting report unavailable");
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
      render(
        <Opponent surface={surface} id="s" game={game} selected="scout4" />,
      );
    const zero = show("one");
    expect(zero).toContain("0 of 3");
    expect(zero).toContain("No matching plays in this game");
    expect(zero).not.toContain(topics.scout4.action);
    expect(zero).not.toContain(topics.scout4.observed);
    expect(words(show("unclear"))).toContain("No clips yet");
    expect(words(show("unknown"))).toContain("Game unavailable");
    expect(
      words(render(<Opponent surface={surface} id="s" selected="scout15" />)),
    ).toContain("Finding unavailable");
    expect(
      render(<Opponent surface={surface} id="s" selected="scout4" />),
    ).not.toContain("unclear, excluded");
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
    expect(html).toContain("No matching plays in this game");
    expect(html).not.toContain("How to counter");
    expect(html).toContain("Recent games");
  });

  it("leaves no empty block where film has nothing to add to the habits", () => {
    const surface = build(["scout4"]);
    Object.assign(surface.data.evidence, {
      skating: [{ id: "s", state: "no_film", game: { at: 1, vs: "Bears" } }],
    });
    const html = render(<Opponent surface={surface} id="s" />);
    expect(html).not.toMatch(/<section[^>]*hone-prep__list[^>]*><\/section>/);
    expect(html).not.toContain("No film of their games");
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
      replay: { start: 158, end: 170 },
    } as const;
    a.clips = [
      { ...clip, id: "contrast", at: 180, matched: false, score: 99 },
      clip,
    ];
    b.clips = [clip];
    expect(retained(side.findings)).toBe(2);
    const view = () => render(<Opponent surface={surface} id="s" />);
    const read = {
      finding: side.findings[0] as Finding,
      subject: { kind: "scout" as const, id: "s" },
    };
    expect(shownOf(read)?.moment.decision).toBe(164);
    expect(view()).toMatch(/Watch \d/);
    expect(view()).toContain("Game film, 2:44");
    // A clip without a short replay still opens in the film room.
    a.clips = b.clips = [{ ...clip, replay: undefined }];
    expect(view()).not.toMatch(/Watch \d/);
    expect(view()).toContain("Game film, 2:44");
    a.clips = [];
    b.clips = [];
    expect(retained(side.findings)).toBe(0);
    expect(shownOf(read)).toBeUndefined();
    expect(view()).not.toMatch(/Watch \d|Game film/);
    expect(view()).toContain("Examples");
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
      <Match
        surface={surface}
        page={{ name: "match", id: "s", counter: "scout4" }}
      />,
    );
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
    const surface = build(keys);
    for (const key of keys) {
      const html = render(<Opponent surface={surface} id="s" selected={key} />);
      const list = html.match(/<ul[^>]*aria-label="Habits"[\s\S]*?<\/ul>/)?.[0];
      const rows = list?.match(/<li[\s\S]*?<\/li>/g) ?? [];
      expect(rows).toHaveLength(keys.length);
      const row = rows[keys.indexOf(key)];
      expect(row).toContain('aria-current="true"');
      const t = topics[key];
      for (const content of [t.name, "2 of 3"]) expect(row).toContain(content);
      // What is counted stands under every name.
      expect(html).not.toContain("unclear, excluded");
      for (const content of [t.observed, t.action, t.more])
        expect(html).toContain(content);
      expect(html).toContain("Practice from film");
      expect(html).not.toMatch(/<video|Watch \d|href=""/);
    }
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
      replay: { start: 0, end: 10 },
    } as const;
    read.games.unshift({ ...game, id: "other", clips: [clip] });
    game.clips.push({ ...clip, id: "b", matched: false });
    const postgame = () =>
      render(<Prep surface={surface} phase={2} selected="scout1" />);
    expect(postgame()).not.toContain("Time of the clip");
    game.clips.push({ ...clip, id: "c" });
    expect(postgame()).toContain("Time of the clip");
    expect(render(<Prep surface={surface} phase={1} />)).not.toContain(
      "Time of the clip",
    );
  });
  it("limits the bench to five team and opponent calls, with the in-net response only when supported", () => {
    const surface = build(["scout4", "scout3", "scout11", "scout1"]);
    const bench = (selected?: Metric) =>
      render(<Prep surface={surface} phase={1} selected={selected} />);
    const html = bench();
    expect(html.match(/type="radio"/g)).toHaveLength(5);
    expect(html).toContain(benchCall("scout4"));
    expect(html.indexOf(benchCall("press2"))).toBeGreaterThan(-1);
    expect(bench("scout3")).toContain(goalieCounters.scout3?.action);
    expect(bench("touch")).not.toContain("<strong>Goalie</strong>");
    expect(html).not.toMatch(/Set at release|[Ww]ide entries|of 3|Watch/);
    surface.data.next.kind = "scrimmage";
    expect(render(<Prep surface={surface} />)).not.toMatch(
      /Inside pressure|Goalie/,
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
    const after = render(
      <Prep surface={surface} phase={2} selected="scout1" />,
    );
    const match = render(
      <Match
        surface={surface}
        page={{ name: "match", id: side.id, counter: "scout1" }}
      />,
    );
    const meeting = (reads?: Record<string, Metric | null>) =>
      render(<Meeting surface={surface} game="one" reads={reads} />);
    for (const report of [after, match, meeting()]) {
      expect(report).toContain(topics.scout1.action);
      expect(report).not.toContain(topics.scout2.action);
    }
    const rows = after.slice(after.indexOf('aria-label="In this game"'));
    expect(rows).toContain(topics.press2.name);
    expect(rows).not.toContain(topics.scout1.name);
    // Our own play comes first when nothing is chosen.
    const first = render(<Prep surface={surface} phase={2} />);
    expect(first.slice(first.indexOf('aria-label="In this game"'))).toContain(
      topics.scout1.name,
    );
    expect(match).not.toContain(topics.scout7.action);
    expect(meeting()).not.toContain(topics.scout7.action);
    expect(meeting({ c: null })).toContain(topics.scout7.action);
    expect(
      words(
        render(
          <Match
            surface={surface}
            page={{ name: "match", id: side.id, game: "other" }}
          />,
        ),
      ),
    ).toContain("No line in this game");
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

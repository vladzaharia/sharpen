import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import { Meeting, Opponent } from "../prep-scout";
import { Ticks } from "../prep-ticks";
import { Cues } from "../prep-verdict";
import { Match } from "../prep-versus";
import { verdicts, whatToDo } from "../prep-words";
import { ReviewSurface } from "./index";
import type { Surface } from "./model";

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
vi.mock("./scouting.css?url", () => ({ default: "" }));
vi.mock("./review.css?url", () => ({ default: "/review.css" }));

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

describe("Game prep repairs", () => {
  it("draws the club’s own logo over the whole team’s counts", () => {
    const { data } = build(["scout1"]);
    data.practice.roster = [{ id: "7", name: "Shoresy", number: "7" }] as never;
    const match = data.evidence.matchups[0];
    if (!match) throw Error("Missing matchup");
    match.units = [{ players: ["7"], findings: match.findings }] as never;
    const html = render(
      <ReviewSurface
        data={data}
        staff
        logo="/club.png"
        start="matchups"
        onBack={vi.fn()}
        practice={vi.fn()}
        clip={vi.fn()}
        dispute={vi.fn()}
      />,
    );
    expect(html).toContain('src="/club.png"');
  });
  it("sets the count of the game before beside this one, without a sign", () => {
    const surface = build(["scout1"]);
    const old = sample("press2", "old");
    surface.data.evidence.team = [
      {
        ...old,
        hits: 1,
        games: old.games.map((g) => ({ ...g, hits: 1, at: g.at - 86400 })),
      },
    ];
    const found = verdicts(
      surface.data as unknown as Surface["data"],
      undefined,
      game as unknown as Parameters<typeof verdicts>[2],
      [
        {
          finding: { ...sample("press2"), hits: 3 },
          subject: { kind: "matchup", id: "s" },
        },
      ],
    );
    const html = render(<Cues verdicts={found} choose={() => {}} />);
    expect(html).toMatch(/3 of \d+<small>Before 1 of \d+<\/small>/);
    expect(html).not.toMatch(/<svg|<s>|Better|Work on it/);
  });
});

describe("Game prep choices", () => {
  it("offers the drill, or nothing, when the film has no play drawn", () => {
    const shown = (matched: boolean) =>
      ({
        moment: { key: "support", matched, goalie: false },
      }) as unknown as Parameters<typeof whatToDo>[0];
    expect(whatToDo(shown(false), true)).toBe("do");
    expect(whatToDo(shown(true), true)).toBe("drill");
    expect(whatToDo(shown(true), false)).toBeUndefined();
  });
  it("keeps the chosen habit when a game never showed it", () => {
    const surface = build(["scout1", "scout2"]);
    surface.data.evidence.scouts[0]?.findings.push(sample("scout7", "other"));
    const html = words(
      render(
        <Opponent surface={surface} id="s" game="other" selected="scout1" />,
      ),
    );
    expect(html).toContain("No clips in this game");
    expect(html).not.toContain(topics.scout7.action);
  });
  it("holds the chosen line by its skaters and says why none is shown", () => {
    const surface = build(["scout1"]);
    const roster = ["19", "7"].map((number) => ({
      id: number,
      name: `Skater ${number}`,
      number,
    }));
    surface.data.practice.roster = roster as never;
    const match = surface.data.evidence.matchups[0];
    if (!match) throw Error("Missing matchup");
    const unit = (id: string) => ({ players: [id], findings: match.findings });
    match.units = [unit("19"), unit("7")] as never;
    const shown = (line?: string[], game?: string) =>
      words(
        render(
          <Match
            surface={surface}
            page={{ name: "match", id: "s", line, game }}
          />,
        ),
      );
    const sweaters = (line?: string[]) =>
      render(
        <Match surface={surface} page={{ name: "match", id: "s", line }} />,
      ).match(/hone-scout__line".*?<\/ul>/)?.[0];
    expect(sweaters(["7"])).toContain("Skater 7<");
    expect(sweaters()).toContain("Skater 19<");
    match.units = [unit("unknown")] as never;
    expect(shown()).toContain("No line named");
    match.units = [];
    expect(shown()).toContain("met them yet");
    expect(shown(undefined, "one")).toContain("in this game");
  });
});

describe("Game prep dates", () => {
  it("are in the team's timezone", () => {
    const surface = build(["scout1"]);
    const late = Date.UTC(2026, 11, 8, 6, 30) / 1000;
    for (const side of surface.data.evidence.scouts)
      for (const finding of side.findings)
        for (const played of finding.games) played.at = late;
    for (const side of surface.data.evidence.scouts) side.last = late;
    const shown = () =>
      words(render(<Opponent surface={surface} id="s" game="one" />));
    expect(shown()).toContain("Dec 7");
    Object.assign(surface.data, { timeZone: "America/New_York" });
    expect(shown()).toContain("Dec 8");
  });
});

describe("Game prep review", () => {
  it("counts an earlier game of none, which the recount drops", () => {
    const surface = build(["scout1"]);
    const side = surface.data.evidence.scouts[0];
    const finding = side?.findings[0];
    const played = finding?.games[0];
    if (!side || !finding || !played) throw Error("Missing finding");
    Object.assign(finding, {
      games: [{ ...played, id: "before", at: 10, hits: 0, seen: 3 }],
    });
    const [verdict] = verdicts(surface.data, side, game, [
      { finding, subject: { kind: "scout", id: "s" } },
    ]);
    expect(verdict?.before).toMatchObject({ id: "before" });
  });
  it("draws no marks past ten", () => {
    expect(render(<Ticks hits={3} seen={11} />)).not.toContain("<i");
    expect(render(<Ticks hits={1} seen={3} />).match(/<i/g)).toHaveLength(3);
  });
  it("says what the old scouting page said", () => {
    const surface = build(["scout1"]);
    const html = words(render(<Opponent surface={surface} id="s" />));
    expect(html).toContain("Jan 15");
    expect(html).toContain("2 of 3");
  });
  it("shows the club the page holds, after Back too", () => {
    const surface = build(["scout1"]);
    const side = surface.data.evidence.scouts[0];
    if (!side) throw Error("Missing club");
    surface.data.evidence.scouts.push({ ...side, id: "t", name: "Wolves" });
    const shown = (club?: string) =>
      words(render(<Meeting surface={surface} game="one" club={club} />));
    expect(shown("t")).toContain("Scouting Wolves");
    expect(shown("s")).toContain("Scouting Seals");
  });
});

describe("Game prep names and order", () => {
  it("calls the group Habits and keeps the names on the rink in one order", () => {
    const surface = build(["scout1", "scout4"]);
    const names = (selected: Metric) =>
      render(<Opponent surface={surface} id="s" selected={selected} />)
        .split('aria-label="On the rink"')[1]
        ?.match(/<b>[^<]+<\/b>/g);
    expect(names("scout1")).toEqual(names("scout4"));
    expect(
      render(<Match surface={surface} page={{ name: "match", id: "s" }} />),
    ).not.toContain("How to counter");
  });
});

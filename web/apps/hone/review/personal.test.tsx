import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { combine } from "../../../../src/team/coaching/control";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import {
  type EvidenceGame,
  type Finding,
  topics,
} from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { filmDrill, filmPlan } from "../../../../src/team/film-plan";
import { Prep } from "../prep";
import { MyPrep } from "../prep-mine";
import { playerReplay, type Surface } from "./model";
import { PlayerReview } from "./personal";
import { Players } from "./players";
import { Team } from "./team";

vi.mock("../replay/rink.css?url", () => ({ default: "/rink.css" }));
vi.mock("../../../rinks/browse", () => ({
  useRinkBrowser: () => ({ show: vi.fn() }),
}));
vi.mock("../film/still", async (original) => ({
  ...(await original<object>()),
  FilmStill: () => null,
}));
vi.mock("./frame.css?url", () => ({ default: "/frame.css" }));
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
vi.mock("../replay/answer.css?url", () => ({ default: "/answer.css" }));
vi.mock("../../../shell/side.css?url", () => ({ default: "/side.css" }));

const self = { id: "one", name: "Hollander", number: "24" };
const recent: EvidenceGame = {
  id: "recent",
  title: "Lakers",
  at: 1800000000,
  hits: 1,
  seen: 2,
  unclear: 1,
  clips: [{ id: "only", angle: "rink", at: 37, matched: true, score: 95 }],
};
const older = {
  ...recent,
  id: "old",
  title: "Fog Hawks",
  at: recent.at - 86400,
  clips: [],
  hits: 2,
  seen: 3,
  unclear: 0,
};
const entry: Finding = {
  key: "onTime",
  hits: 3,
  seen: 5,
  unclear: 1,
  games: [recent, older],
};

function surface(personal = [entry], role: Recap["role"] = "skater"): Surface {
  const report = {
    gameId: recent.id,
    title: recent.title,
    startsAt: recent.at,
    personId: self.id,
    name: self.name,
    number: 12,
    role,
    seconds: 724,
    shifts: 15,
    longest: 82,
    goalsFor: 2,
    goalsAgainst: 1,
    partners: [],
    url: "",
  };
  const plan = filmPlan([report]);
  return {
    staff: false,
    select: vi.fn(),
    open: vi.fn(),
    practice: vi.fn(),
    report: vi.fn(() => vi.fn()),
    data: {
      team: "t",
      name: "Team",
      hone: true,
      plus: true,
      now: recent.at + 86400,
      last: null,
      next: {
        id: "next",
        startsAt: recent.at + 90000,
        endsAt: recent.at + 93600,
        kind: "game",
        title: "Otters",
        opponent: "otters",
        spot: null,
        role,
        official: null,
        unit: [],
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
      evidence: { personal, team: [], scouts: [], players: [], matchups: [] },
      reviews: [{ ...report, plan, drill: filmDrill(plan), official: null }],
    },
  };
}

describe("scheduled rinks in preparation and review", () => {
  it("shows the upcoming venue before the game, and the exact past game in reviews", () => {
    const props = surface();
    const { data } = props;
    if (!data.next || !data.evidence) throw new Error("Missing schedule");
    data.next.rink = "KCI, Rink 3";
    data.last = {
      ...data.next,
      id: recent.id,
      title: recent.title,
      startsAt: recent.at,
      rink: "Sno-King Renton",
    };
    data.evidence.team = [entry];
    const staff = { ...props, staff: true };
    for (const html of [
      renderToStaticMarkup(<MyPrep surface={props} />),
      renderToStaticMarkup(<Prep surface={staff} phase={0} />),
    ]) {
      expect(html).toContain('class="rink-place-link">KCI, Rink 3');
      expect(html).not.toContain("Sno-King Renton");
    }
    for (const html of [
      renderToStaticMarkup(<Prep surface={staff} phase={2} />),
      renderToStaticMarkup(<PlayerReview surface={props} game={recent.id} />),
      renderToStaticMarkup(<Team surface={staff} game={recent.id} />),
    ]) {
      expect(html).toContain('class="rink-place-link">Sno-King Renton');
      expect(html).not.toContain("KCI, Rink 3");
    }
    data.last.startsAt = older.at;
    for (const game of [undefined, older.id, data.next.id]) {
      expect(
        renderToStaticMarkup(<PlayerReview surface={props} game={game} />),
      ).not.toContain("Rink guide");
      expect(
        renderToStaticMarkup(<Team surface={staff} game={game} />),
      ).not.toContain("Rink guide");
    }
  });

  it("keeps ambiguous venue text without opening a guide", () => {
    const props = surface();
    if (!props.data.next) throw new Error("Missing schedule");
    props.data.next.rink = "Everett";
    const html = renderToStaticMarkup(<MyPrep surface={props} />);
    expect(html).toContain("Everett");
    expect(html).not.toContain("Rink guide");
  });
});

describe("game film from a review", () => {
  it("opens a matched jersey without counting it as a reviewed game or a shift", () => {
    const p = surface([]);
    p.data.reviews = [];
    p.visit = vi.fn();
    const row = {
      id: "game-job",
      game: "ice-job",
      sessionId: "a".repeat(32),
      startsAt: recent.at,
      seconds: 3600,
      opponent: "Drop-in, West",
      myNumber: 0,
      myColor: 9,
    };
    p.data.replays = [row];
    const html = () => renderToStaticMarkup(<PlayerReview surface={p} />);
    expect(html()).toContain("My open ice");
    expect(html()).toContain("#0, blue");
    expect(html()).not.toMatch(/No games|Shift|Game review|Total ice/);
    const { myColor, myNumber, ...session } = row;
    p.data.replays = [session];
    expect(html()).not.toContain("My open ice");
    p.data.replays = [{ ...session, going: true }];
    expect(html()).toContain("My open ice");
    expect(html()).toContain("Going");
    expect(html()).not.toContain("#0, blue");
    p.data.replays = [{ ...session, going: true, myColor, myNumber }];
    expect(html()).toContain("#0, blue");
    expect(html()).not.toContain(", Going");
    const combined = surface();
    const total = () =>
      renderToStaticMarkup(<PlayerReview surface={combined} />);
    const baseline = total();
    combined.visit = p.visit;
    combined.data.replays = [row];
    expect(total()).toContain("My open ice");
    expect(total()).toContain("Overall");
    expect(total().match(/\d+ shifts?/gi)).toEqual(
      baseline.match(/\d+ shifts?/gi),
    );
    for (const entry of [
      { myColor: 0 },
      { myNumber: 100 },
      { myNumber: -1 },
      { sessionId: "" },
    ]) {
      p.data.replays = [{ ...row, ...entry }];
      expect(html()).not.toContain("My open ice");
    }
    p.data.replays = [row];
    p.data.plus = false;
    expect(html()).not.toContain("My open ice");
    p.data.plus = true;
    p.staff = true;
    expect(
      renderToStaticMarkup(<PlayerReview surface={p} player={self.id} />),
    ).not.toContain("My open ice");
  });
  it("opens the single replay listed for that game only while access is enabled", () => {
    const props = surface();
    const data = props.data;
    props.replay = vi.fn();
    const row = {
      id: "job",
      game: recent.id,
      startsAt: recent.at,
      seconds: 1200,
      opponent: recent.title,
    };
    const render = () =>
      renderToStaticMarkup(<PlayerReview surface={props} game={recent.id} />);
    expect(render()).not.toContain("Watch replay");
    data.replays = [row];
    expect(playerReplay(data, false, recent.id)).toEqual({
      page: "replays",
      game: "job",
      at: 0,
      playerView: true,
    });
    expect(render()).toContain("Watch replay");
    expect(playerReplay(data, false, older.id)).toBeUndefined();
    expect(
      playerReplay({ ...data, plus: false }, false, recent.id),
    ).toBeUndefined();
    expect(
      playerReplay({ ...data, hone: false }, false, recent.id),
    ).toBeUndefined();
    data.replays.push({ ...row, id: "another" });
    expect(render()).not.toContain("Watch replay");
  });

  it("accepts an explicit historical link for this player and date, including jersey zero", () => {
    const data = surface().data;
    const review = data.reviews?.[0];
    if (!review) throw new Error("Missing review");
    const date = "2030-01-13";
    const game = scrimmageKey(date);
    const recap = { ...review, gameId: game, number: 0 };
    const session = {
      date,
      startsAt: recent.at,
      endsAt: recent.at + 1200,
      rink: "Rink",
      opponent: recent.title,
      offensive: 15,
      goals: [],
      myNumber: 0,
      skaters: [
        {
          ...recap,
          role: "skater" as const,
          shiftStarts: [0],
          shiftSeconds: [60],
        },
      ],
    };
    data.scrimmages = { sessions: [session] };
    expect(playerReplay(data, false, game, recap)).toEqual({
      page: "scrimmages",
      game: date,
      at: 0,
      detail: "0",
      playerView: true,
    });
    expect(playerReplay(data, true, game, recap)).toBeUndefined();
    expect(
      playerReplay(data, false, game, { ...recap, personId: "other" }),
    ).toBeUndefined();
    expect(
      playerReplay(data, false, game, { ...recap, number: 12 }),
    ).toBeUndefined();
    expect(playerReplay(data, false, older.id, recap)).toBeUndefined();
    session.myNumber = 12;
    expect(playerReplay(data, false, game, recap)).toBeUndefined();
    expect(
      playerReplay(data, false, game, { ...recap, number: 12 }),
    ).toBeUndefined();
  });
});

describe("personal coaching", () => {
  it("shows only the selected game's jersey and omits a changing jersey from all games", () => {
    const games: EvidenceGame[] = [
      { ...recent, session: "practice", print: { number: 0, color: 9 } },
      { ...older, session: "scrimmage", print: { number: 7, color: 14 } },
    ];
    const props = surface();
    props.staff = true;
    props.data.reviews = [];
    props.data.evidence?.players.push({
      id: self.id,
      findings: [{ ...entry, games }],
    });
    const all = renderToStaticMarkup(<Players surface={props} />);
    expect(all).toContain("You");
    expect(all).not.toMatch(/Jersey \d|Blue|Light blue/);
    const overview = renderToStaticMarkup(
      <PlayerReview surface={props} player={self.id} />,
    );
    expect(overview.split("</header>")[0]).not.toMatch(
      /Jersey \d|Blue|Light blue/,
    );
    const current = renderToStaticMarkup(
      <PlayerReview surface={props} player={self.id} game={recent.id} />,
    );
    expect(current).toContain("Jersey 0");
    expect(current).toContain("Blue");
    expect(current).not.toMatch(/Light blue|Jersey 24/);
    for (const html of [
      renderToStaticMarkup(<Players surface={props} game={older.id} />),
      renderToStaticMarkup(
        <PlayerReview surface={props} player={self.id} game={older.id} />,
      ),
    ]) {
      expect(html).toContain("Jersey 7");
      expect(html).not.toMatch(/Jersey 0|Jersey 24|Blue|Watch /);
    }
    expect(
      renderToStaticMarkup(
        <PlayerReview surface={props} player={self.id} game={older.id} />,
      ),
    ).toContain("Light blue");
  });

  it("keeps the imported jersey when it agrees and withholds conflicting game assignments", () => {
    const reading = (number: number, color: number): Finding => ({
      ...entry,
      games: [{ ...recent, print: { number, color } }],
    });
    const props = surface([reading(12, 9)]);
    const header = () =>
      renderToStaticMarkup(
        <PlayerReview surface={props} game={recent.id} />,
      ).split("hr-bio")[1];
    expect(header()).toContain("Jersey 12");
    expect(header()).toContain("Blue");
    const staff = { ...props, staff: true };
    expect(renderToStaticMarkup(<Players surface={staff} />)).toContain(
      "Jersey 12",
    );
    props.data.evidence?.personal.push(reading(12, 4));
    expect(header()).not.toMatch(/Jersey \d|Blue|Red/);
    props.data.evidence?.personal.splice(0, 2, reading(0, 9));
    expect(header()).not.toMatch(/Jersey \d|Blue/);
  });

  it("does not substitute the roster or a clip for a missing session print", () => {
    const props = surface([
      {
        ...entry,
        games: [
          {
            ...recent,
            session: "practice",
            clips: recent.clips.map((c) => ({
              ...c,
              print: { number: 0, color: 4 },
            })),
          },
          older,
        ],
      },
    ]);
    props.data.reviews = [];
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game={recent.id} />,
    );
    expect(html).not.toMatch(/Jersey \d|Red/);
    expect(
      renderToStaticMarkup(<PlayerReview surface={props} game={older.id} />),
    ).toContain("Jersey 24");
  });

  it("groups the selected game's estimates and official line before the coaching actions", () => {
    const props = surface();
    const review = props.data.reviews?.[0];
    if (!review) throw Error();
    review.official = {
      goalie: false,
      goals: 1,
      assists: 2,
      points: 3,
      pim: 0,
      saves: 0,
      goalsAgainst: 0,
    };
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game={recent.id} />,
    );
    const [estimates, rest] = html.split("Official stats");
    const [official, coaching] = (rest ?? "").split(topics.onTime.name);
    expect(estimates).toContain("Video estimates");
    expect(estimates).toContain("On-ice goals: 2 for, 1 against");
    expect(official).toContain("Points");
    expect(official).not.toMatch(/Ice time|On-ice goals|Watch /);
    expect(coaching).toContain("Watch 0:37");
    expect(coaching).toContain("Report a wrong jersey");
  });

  it("pairs the chosen game's read, clip and exercise and separates the imported plan", () => {
    const props = surface();
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game={recent.id} />,
    );
    const [lead, report] = html.split("Film report");
    expect(lead).toContain("Jersey 12");
    expect(lead).toContain("12:04");
    expect(lead).toContain("1:22");
    expect(lead).toContain("1 of 2");
    expect(lead).not.toContain("unclear");
    expect(lead).toContain(topics.onTime.action);
    expect(lead).toContain(topics.onTime.observed);
    expect(lead).toContain("Watch 0:37");
    expect(lead).toContain("Staggered entry");
    expect(lead).not.toMatch(
      /puck support|Catch in stride|3 of 5|Official stats/,
    );
    expect(report).toContain("puck support");
    expect(report).toContain("Catch in stride");
    expect(html).not.toContain("Low outlet");
    expect(props.report).toHaveBeenCalledWith(recent.id);
  });

  it("shows the selected scrimmage, source and comparable history without mixing roles or inferring a play", () => {
    const props = surface([]);
    const reviews = props.data.reviews;
    const r = reviews?.[0];
    if (!r || !reviews) throw Error();
    const source = "https://skyblue-hockey.pages.dev/2030-01-01/12/";
    Object.assign(r, {
      kind: "scrimmage",
      url: source,
      neutral: 51,
      located: 74,
      estimatedEdges: 1,
      offensive: 21,
      defensive: 28,
      shifts: 3,
      seconds: 243,
      longest: 97,
      shiftSeconds: [75, 97, 71],
      partners: [
        { number: 22, seconds: 180 },
        { number: 9, seconds: 90 },
        { number: 7, seconds: 85 },
        { number: 8, seconds: 42 },
      ],
    });
    const earlier = {
      ...r,
      gameId: "earlier",
      startsAt: r.startsAt - 604800,
      seconds: 250,
    };
    reviews.push(
      earlier,
      { ...earlier, gameId: "practice", kind: "practice", seconds: 90 },
      { ...earlier, gameId: "net", role: "goalie", seconds: 92 },
      { ...earlier, gameId: "theirs", personId: "someone", seconds: 94 },
    );
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game={recent.id} />,
    );
    expect(html).toContain(`href="${source}"`);
    expect(html).toContain('rel="noopener noreferrer"');
    for (const fact of [
      "4:03",
      "1:15",
      "1:37",
      "1:11",
      "1 estimated start or end",
      "74% of ice time located",
      "51%",
      "28%",
      "21%",
      "3:00, 74%",
      "1 more jersey",
    ])
      expect(html).toContain(fact);
    const overview = renderToStaticMarkup(<PlayerReview surface={props} />);
    expect(overview).toContain("4:10 on ice");
    expect(overview).toContain("8:13");
    expect(overview).toContain("1:32 in net");
    expect(overview).not.toMatch(/1:34 on ice|Shared ice|<video/);
    expect(html).not.toMatch(
      /4:10 on ice|1:30 on ice|1:32 on ice|1:34 on ice|on puck|possession|<video|<iframe/i,
    );
    const old = renderToStaticMarkup(
      <PlayerReview surface={props} game="net" />,
    );
    expect(old).not.toMatch(
      /Recent scrimmages|Shared ice|Open report|Shift lengths|Zone time/,
    );
  });
  it("keeps the older denominator and history without borrowing a newer clip, jersey or stats", () => {
    const props = surface();
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game="old" />,
    );
    expect(html).toContain("2 of 3");
    expect(html).toContain("Examples");
    expect(html).not.toMatch(
      /Watch |Jersey 12|Video estimates|Film report|unclear/,
    );
    expect(props.report).toHaveBeenCalledWith("old");
  });

  it("uses only a comparable example for next game and labels the report separately", () => {
    const practice: EvidenceGame = {
      ...recent,
      id: "practice",
      session: "practice",
      clips: [
        { id: "practice", at: 78, matched: false, angle: "rink", score: 100 },
      ],
    };
    const props = surface([{ ...entry, games: [practice, ...entry.games] }]);
    const html = renderToStaticMarkup(<MyPrep surface={props} />);
    expect(html).toContain("3 of 5 entries");
    expect(html).toContain("Film report");
    expect(html).not.toMatch(/1:18|Warm-up/);
  });

  it("keeps a missed read distinct from the target and avoids duplicate practice links", () => {
    const props = surface([
      {
        ...entry,
        key: "touch",
        games: [
          {
            ...recent,
            hits: 0,
            clips: recent.clips.map((c) => ({ ...c, matched: false })),
          },
        ],
      },
    ]);
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game={recent.id} />,
    );
    expect(html).toContain("0 of 2");
    expect(html).toContain("Improve");
    expect(html).toContain("What counts");
    expect(html.match(/Catch in stride/g)).toHaveLength(1);
  });

  it("keeps the pair and trio links when the film report and the finding share a title", () => {
    const props = surface([{ ...entry, key: "support" }]);
    const review = props.data.reviews?.[0];
    if (!review) throw Error();
    Object.assign(review, { defensive: 60, offensive: 30 });
    review.plan = filmPlan([review]);
    review.drill = filmDrill(review.plan);
    expect(review.drill).toEqual(topics.support.drill);
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game={recent.id} />,
    );
    const [finding, report] = html.split("Film report");
    expect(finding).toContain("Low outlet, 3 skaters");
    expect(report).toContain("Low outlet, 2 skaters");
  });
  it("keeps reviewed goalie actions and imported goalie exercises in goal", () => {
    const props = surface([entry, { ...entry, key: "hold" }], "goalie");
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game={recent.id} />,
    );
    expect(html).toContain("In net");
    expect(html).toContain("Cover a slow feed");
    expect(html).toContain("Across and set");
    expect(html).not.toMatch(
      /Longest|Shifts|Staggered entry|Catch in stride|Official stats/,
    );
  });

  it("separates sampled control time from the jersey report and never projects a team share from one second", () => {
    const props = surface();
    const e = props.data.evidence;
    if (!e) throw Error();
    e.times = [
      {
        id: recent.id,
        home: "Team",
        away: recent.title,
        side: "home",
        practice: false,
        ...combine(
          [{ start: 37, end: 38, control: "home", number: 12, visible: [12] }],
          new Map([[12, self.id]]),
          false,
        ),
      },
    ];
    const html = renderToStaticMarkup(
      <PlayerReview surface={props} game={recent.id} />,
    );
    expect(html).toContain("12:04");
    expect(html).toContain("In reviewed clips");
    expect(html).toContain("On puck");
    expect(html).toContain(">1 s<");
    expect(html).not.toContain("Team share");
    expect(
      renderToStaticMarkup(<PlayerReview surface={props} game="old" />),
    ).not.toContain("On puck");
  });

  it("keeps the report drill when no reviewed play qualifies", () => {
    const props = surface([]);
    for (const page of [
      <MyPrep key="prep" surface={props} />,
      <PlayerReview key="review" surface={props} />,
    ]) {
      const html = renderToStaticMarkup(page);
      expect(html).toContain("Catch in stride");
      expect(html).not.toMatch(
        /Examples|Watch |No confirmed observations|No film/,
      );
    }
  });
});

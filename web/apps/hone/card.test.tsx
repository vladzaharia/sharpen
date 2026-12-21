import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../src/team/coaching/topics";
import type { VideoJob } from "../../../src/team/coaching/video-api";
import type { Recap } from "../../../src/team/coaching/view";
import { reviewedUnit } from "./card";
import type { HubData } from "./data";
import { HoneFooter } from "./entry";
import type { Desk } from "./video/api";
import { History } from "./video/history";

const { query, linked } = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return { query: vi.fn(), linked: vi.fn() };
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
  useSearch: () => ({ game: "stale", player: "someone" }),
  Link: ({ search, children }: { search: object; children: ReactNode }) => {
    linked(search);
    return children;
  },
}));

function finding(key: Metric, id = "final"): Finding {
  const stats = { hits: 1, seen: 2, unclear: 1 };
  return {
    key,
    ...stats,
    games: [{ id, title: "Bears", at: 10, clips: [], ...stats }],
  };
}

function render(view: ReactNode) {
  linked.mockClear();
  const html = renderToStaticMarkup(view);
  return { html, search: linked.mock.calls[0]?.[0] };
}

function fixture() {
  const evidence: NonNullable<HubData["evidence"]> = {
    personal: [],
    players: [],
    scouts: [],
    team: [],
    matchups: [],
  };
  const self = { id: "private", name: "Kim" };
  const data: HubData = {
    team: "ours",
    guildId: "server",
    csrf: "",
    name: "Club",
    now: 30,
    next: null,
    last: null,
    hone: true,
    plus: true,
    practice: {
      self,
      roster: [self],
      revision: 0,
      favorites: [],
      priorities: [],
      log: [],
      shared: [],
      plan: null,
    },
    evidence,
  };
  const job: VideoJob = {
    id: "job",
    gameId: "final",
    state: "complete",
    level: "own",
    title: "Bears",
    startsAt: 10,
    created: 20,
    clips: 0,
    seen: 2,
    coverage: null,
    error: null,
  };
  const desk = { guild: data.guildId, data, options: { jobs: [job] } } as Desk;
  query.mockReturnValue({ data, isFetchedAfterMount: true });
  const card = (staff = true, game = "final") =>
    render(<HoneFooter staff={staff} team="ours" game={game} />);
  const history = () => render(<History desk={desk} />);
  return { data, evidence, job, card, history };
}

const target = (section: string, game = "final") => ({
  guild: "server",
  team: "ours",
  section,
  game,
});

describe("game coaching links", () => {
  it("names the reviewed opportunities behind every card count", () => {
    for (const key of Object.keys(topics) as Metric[]) {
      const one = reviewedUnit({ key, seen: 1 });
      expect(one).toMatch(/^reviewed [a-z]+/);
      expect(reviewedUnit({ key, seen: 2 })).not.toEqual(one);
    }
    expect(reviewedUnit({ key: "touch", seen: 2 })).toBe(
      "reviewed wall passes",
    );
    expect(reviewedUnit({ key: "offside", seen: 1 })).toBe("reviewed entry");
    expect(reviewedUnit({ key: "hold", seen: 2 })).toBe(
      "reviewed shots in reach",
    );
    expect(reviewedUnit({ key: "scout11", seen: 3 })).toBe(
      "reviewed wide rushes",
    );
  });
  it.each([false, true])(
    "resolves an exact recording independently of a report, staff %s",
    (staff) => {
      const { data, card, evidence } = fixture();
      const replay = {
        id: "game-first",
        game: "final",
        opponent: "Bears",
        startsAt: 10,
        seconds: 3650,
      };
      data.replays = [{ ...replay, id: "game-other", game: "other" }, replay];
      const own = card(staff);
      expect(own.search).toEqual(target("replays", replay.id));
      expect(own.html).toContain("Watch replay");
      expect(own.html).toContain("60:50");
      expect(card(staff, "missing").html).toBe("");
      if (staff) evidence.team.push(finding("support"));
      else evidence.personal.push(finding("onTime"));
      expect(card(staff).search).toEqual(target(staff ? "team" : "review"));
      expect(linked.mock.calls[1]?.[0]).toEqual(target("replays", replay.id));
      data.hone = false;
      expect(card(staff).html).toBe("");
      data.hone = true;
      data.plus = false;
      expect(card(staff).html).toBe("");
    },
  );
  it.each(["reset", "onTime"] as const)(
    "opens player-only %s from both Rally surfaces without a personal cue",
    (key) => {
      const { evidence, card, history } = fixture();
      evidence.players.push({ id: "private", findings: [finding(key)] });
      for (const { html, search } of [card(), history()]) {
        expect(search).toEqual(target("players"));
        expect(html).not.toContain("private");
        expect(html).not.toContain(topics[key].name);
        expect(html).not.toContain(topics[key].action);
      }
      expect(card(false).html).toBe("");
      expect(card(true, "other").html).toBe("");
    },
  );

  it("keeps a team finding ahead of players and excludes unfinished jobs", () => {
    const { evidence, card, history, job } = fixture();
    evidence.players.push({ id: "private", findings: [finding("reset")] });
    evidence.team.push(finding("support"));
    expect(card().search).toEqual(target("team"));
    expect(history().search).toEqual(target("team"));
    job.state = "withdrawn";
    expect(history().search).toBeUndefined();
  });

  it("uses the scheduled game or standalone job ID for a scouting meeting", () => {
    const { evidence, card, history, job } = fixture();
    evidence.scouts.push({
      id: "bears",
      name: "Bears",
      last: 10,
      played: 2,
      findings: [finding("scout0", "other"), finding("scout1")],
    });
    expect(card().search).toEqual(target("scouting"));
    expect(history().search).toEqual(target("scouting"));
    job.gameId = null;
    job.level = "medium";
    expect(history().search).toBeUndefined();
    job.id = "other";
    evidence.players.push({
      id: "private",
      findings: [finding("reset", "other")],
    });
    expect(history().search).toEqual(target("scouting", "other"));
  });

  it("uses the role in the dated report for Stride time and shifts", () => {
    const { data, card, history } = fixture();
    const review = {
      gameId: "final",
      personId: "private",
      role: "goalie",
      shifts: 1,
      seconds: 720,
      plan: { after: "Private cue" },
    } as Recap;
    data.reviews = [review];
    expect(card(false).html).toContain("12:00 in net");
    expect(card(false).html).not.toMatch(/shift|on ice/);
    expect(card().search).toEqual(target("players"));
    expect(card().html).not.toMatch(/Private cue|in net/);
    expect(history().search).toEqual(target("players"));
    review.role = "skater";
    expect(card(false).html).toContain("12:00 on ice · 1 shift");
  });

  it.each(["skater", "goalie"] as const)(
    "uses the dated %s review when the player trains at the other position",
    (role) => {
      const { data, card } = fixture();
      const other = role === "goalie" ? "skater" : "goalie";
      data.practice.position = other;
      const review = {
        gameId: "final",
        personId: "private",
        role,
        shifts: 2,
        seconds: 720,
        plan: { after: "Dated cue" },
      } as Recap;
      data.reviews = [
        { ...review, gameId: "other", role: other },
        { ...review, personId: "someone", role: other },
        review,
      ];
      data.replays = [
        {
          game: "final",
          id: "film",
          startsAt: 10,
          seconds: 3600,
          opponent: "Bears",
        },
      ];
      const view = card(false);
      expect(view.search).toEqual({ ...target("review"), role });
      expect(view.html).toContain(
        role === "goalie" ? "12:00 in net" : "12:00 on ice · 2 shifts",
      );
      expect(linked.mock.calls[1]?.[0]).toEqual({
        ...target("replays", "film"),
        role,
      });
      expect(data.practice.position).toBe(other);
      expect(card().search).toEqual(target("players"));
      expect(card(true).html).not.toContain("Dated cue");
      data.reviews.pop();
      expect(card(false).search).toEqual(target("replays", "film"));
    },
  );

  it("selects only the player's findings from this game when there is no recap", () => {
    const { data, evidence, card } = fixture();
    data.practice.usual = "goalie";
    evidence.personal.push(finding("hold", "other"), finding("onTime"));
    expect(card(false).search).toEqual({ ...target("review"), role: "skater" });
    expect(card(false, "other").search).toEqual({
      ...target("review", "other"),
      role: "goalie",
    });
    expect(card(false, "missing").html).toBe("");
    evidence.personal.push(finding("hold"));
    expect(card(false).html).toContain(topics.hold.name);
    expect(data.practice.usual).toBe("goalie");
    data.plus = false;
    expect(card(false).html).toBe("");
  });

  it("keeps a scrimmage replay and its team findings separate from personal coaching", () => {
    const { data, card, evidence } = fixture();
    data.practice.position = "goalie";
    data.replays = [
      {
        game: "final",
        id: "film",
        kind: "scrimmage",
        startsAt: 10,
        seconds: 600,
        opponent: "Bears",
      },
    ];
    evidence.team.push(finding("support"));
    const view = card(false);
    expect(view.html).toContain("Team findings");
    expect(view.html).not.toMatch(/Your game|on ice|in net/);
    expect(view.search).toEqual({ ...target("team"), role: "skater" });
    expect(linked.mock.calls[1]?.[0]).toEqual({
      ...target("replays", "film"),
      role: "skater",
    });
    expect(card().search).toEqual(target("team"));
    query.mockReturnValue({
      data,
      isFetchedAfterMount: false,
      isFetching: true,
    });
    expect(card(false).html).toBe("");
    query.mockReturnValue({
      data,
      isFetchedAfterMount: true,
      error: new Error("Removed"),
    });
    expect(card(false).html).toBe("");
  });

  it("counts only comparable games in prep and only that game's observations after", () => {
    const { data, evidence, card } = fixture();
    const f = finding("onTime");
    const [recent] = f.games;
    if (!recent) throw new Error("Missing game");
    f.games.push(
      { ...recent, id: "old" },
      { ...recent, id: "drill", session: "practice" },
    );
    evidence.personal.push({ ...f, hits: 2, seen: 4, unclear: 2 });
    data.next = {
      id: "next",
      kind: "game",
      role: "skater",
      spot: "Center",
    } as HubData["next"];
    const prep = card(false, "next").html;
    expect(prep).toContain('class="hone-footer-context">Center</span>');
    expect(prep).toContain(
      "On-time entries · <strong>2 of 4</strong> reviewed entries",
    );
    expect(prep).toContain("2 games · 2 unclear, excluded");
    const final = card(false).html;
    expect(final).toContain(
      "On-time entries · <strong>1 of 2</strong> reviewed entries",
    );
    expect(final).toContain("1 unclear, excluded");
    expect(final).not.toContain("2 games");
    for (const html of [prep, final]) {
      expect(html).toContain(topics.onTime.action);
      expect(html.indexOf(topics.onTime.action)).toBeLessThan(
        html.indexOf("On-time entries"),
      );
    }
  });
});

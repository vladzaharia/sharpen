import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../src/team/coaching/topics";
import type { HoneData, HoneGame } from "../../../src/team/coaching/view";
import { quickSessions } from "../../../src/training/sessions";
import { fitsSession } from "../../../src/training/summary";
import { StageContext } from "../../shell/stage";
import { honeEntry, honeHistory } from "./data";
import { Hub } from "./hub";
import { Video } from "./learn/video";
import { groupWord } from "./library-words";
import { Practice } from "./practice";
import {
  choices,
  drillFor,
  setupCode,
  suggestedSessions,
} from "./training-choice";

vi.hoisted(() =>
  vi.stubGlobal("location", new URL("https://sharpen.example/")),
);
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({}),
  Link: () => null,
}));
vi.mock("../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../offline/signal")>()),
  useSignal: () => ({ on: true, waiting: 0 }),
}));
vi.mock("./hub/home.css?url", () => ({ default: "/home.css" }));
vi.mock("./hub/overview.css?url", () => ({ default: "/overview.css" }));
vi.mock("./film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./film/gap.css?url", () => ({ default: "/gap.css" }));
vi.mock("./replay/answer.css?url", () => ({ default: "/answer.css" }));
vi.mock("./film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("./film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("./replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("./film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("./film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("./film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../../shell/side", () => ({ Touches: () => null, Task: () => null }));
vi.mock("./practice/practice.css?url", () => ({ default: "/practice.css" }));
vi.mock("./runner.css?url", () => ({ default: "/runner.css" }));
vi.mock("./runner-options.css?url", () => ({
  default: "/runner-options.css",
}));
vi.mock("./plan.css?url", () => ({ default: "/plan.css" }));
vi.mock("./library.css?url", () => ({ default: "/library.css" }));
vi.mock("./drill-page.css?url", () => ({ default: "/drill-page.css" }));
vi.mock("./lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("../../shell/side.css?url", () => ({ default: "/side.css" }));
vi.mock("./learn/step.css?url", () => ({ default: "/step.css" }));
vi.mock("./learn/clips.css?url", () => ({ default: "/clips.css" }));
vi.mock("./review/frame.css?url", () => ({ default: "/frame.css" }));

const game: HoneGame = {
  id: "g1",
  title: "Falcons",
  opponent: "other",
  kind: "game",
  spot: "Line 2, left wing",
  startsAt: 1797321600,
  endsAt: 1797325200,
  official: null,
  unit: [],
};
function read(key: Metric): Finding {
  const score = { hits: 3, seen: 5, unclear: 1 };
  return {
    key,
    ...score,
    games: [
      {
        id: game.id,
        at: game.startsAt,
        title: game.title,
        ...score,
        clips: [],
      },
    ],
  };
}
function state(): HoneData & {
  next: HoneGame;
  evidence: NonNullable<HoneData["evidence"]>;
} {
  return {
    team: "t",
    name: "Club",
    now: game.endsAt + 1,
    hone: true,
    plus: true,
    next: {
      ...game,
      id: "g2",
      startsAt: game.startsAt + 86400,
      endsAt: game.endsAt + 86400,
    },
    last: { ...game },
    practice: {
      plan: null,
      self: null,
      favorites: [],
      priorities: [],
      revision: 1,
      shared: [],
      log: [],
      roster: [],
    },
    evidence: {
      team: [read("press2")],
      personal: [read("onTime")],
      players: [],
      matchups: [],
      scouts: [
        {
          id: game.opponent,
          name: game.title,
          played: 1,
          last: game.startsAt,
          findings: [read("scout3")],
        },
      ],
    },
  };
}
const nothing = () => {};
const stage = {
  setTop: nothing,
  setLit: nothing,
  setQuiet: nothing,
  name: nothing,
  arrive: nothing,
};
const noSave = async () => false;
function render(data: HoneData, staff = false) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <StageContext
        value={{
          setTop: nothing,
          setLit: nothing,
          setQuiet: nothing,
          name: nothing,
          arrive: nothing,
        }}
      >
        <Hub
          data={{ ...data, csrf: "", guildId: "g" }}
          busy={false}
          staff={staff}
          go={nothing}
          examples={nothing}
          send={noSave}
        />
      </StageContext>
    </QueryClientProvider>,
  );
}
function exercise(
  data: HoneData,
  detail: string,
  start: "sessions" | "skate" = "sessions",
) {
  return renderToStaticMarkup(
    <StageContext value={stage}>
      <Practice
        state={data.practice}
        start={start}
        detail={detail}
        staff={false}
        send={noSave}
        onBack={nothing}
        busy={false}
      />
    </StageContext>,
  );
}

describe("Training home", () => {
  it("keeps expired video selections from opening a different report", () => {
    const data = state();
    const game = data.evidence.team[0]?.games[0];
    if (!game) throw new Error("Missing game");
    game.clips.push({
      id: "one",
      angle: "rink",
      at: 15,
      score: 1,
      matched: true,
    });
    function video(filters: { subject?: string; game?: string }) {
      return renderToStaticMarkup(
        <Video
          data={{ ...data, csrf: "", guildId: "g" }}
          page="watch"
          busy={false}
          staff
          go={nothing}
          examples={nothing}
          send={noSave}
          filters={filters}
          change={nothing}
          onBack={nothing}
        />,
      );
    }
    expect(video({})).toContain("Watch 0:15");
    for (const filter of [
      { subject: "player-removed" },
      { subject: "team", game: "missing" },
    ]) {
      const page = video(filter);
      expect(page).not.toContain("Watch 0:15");
      expect(page.replace(/<[^>]*>/g, "")).toContain("Film not found");
      expect(page).toContain("Show recordings");
    }
  });

  it("keeps training useful without recommending a hidden team finding", () => {
    const data: HoneData = state();
    data.plus = false;
    data.practice.priorities = [6, 7, 1, 2];
    for (const staff of [true, false]) {
      expect(choices(data, staff).coach).toBeUndefined();
      const html = render(data, staff);
      expect(html).toContain("Drills");
      expect(html).not.toMatch(
        /On-time entries|Near-post looks|Personal coaching|hone-plus|Examples|Manage film|Game film/,
      );
    }
    data.hone = false;
    const selection = choices(data, false);
    expect(selection.lead?.i).toBe(8);
    expect(suggestedSessions(data, false, selection)[0]?.item.title).toBe(
      "Basics at the boards",
    );
    data.practice.favorites = [14];
    expect(choices(data, false).lead?.i).toBe(14);
  });

  it("binds all findings to real setups and keeps personal, team and scout evidence separate", () => {
    for (const key of Object.keys(topics) as Metric[]) {
      const drill = drillFor(key);
      if (!drill) throw Error(key);
      expect(drill.i).toBe(topics[key].drill);
      expect(setupCode(drill.x)).toBe(drill.detail);
    }
    const data = state();
    const mine = choices(data, false);
    expect(mine).toMatchObject({
      paired: true,
      coach: {
        drill: 0,
        detail: "2s",
        example: { key: "onTime", subject: { kind: "personal" } },
      },
    });
    expect(choices(data, true).coach?.example?.subject).toMatchObject({
      kind: "scout",
      id: game.opponent,
    });
    expect(render(data)).toContain("Next step");
    expect(render(data, true)).not.toContain("Next step");
    expect(render(data, true)).not.toContain("On-time entries");
    const team = { ...data, evidence: { ...data.evidence, personal: [] } };
    expect(choices(team, false)).toMatchObject({
      paired: true,
      coach: { detail: "3s", example: { subject: { kind: "team" } } },
    });
    const post = { ...data, next: null };
    const example = choices(post, false).coach?.example;
    if (!example) throw Error();
    expect(example).toMatchObject({
      game: game.id,
      subject: { kind: "personal" },
    });
    const visit = honeHistory([], { page: "review", example });
    expect(honeHistory(visit, 0)[0]?.example).toEqual(example);
    expect(honeHistory(visit, "back")).toEqual([]);
  });

  it("uses a goalie and both skaters for a near-post counter and never suggests it in skater scrimmages", () => {
    const data = state();
    const goalie = { ...data, next: { ...data.next, spot: "Goalie" } };
    const selected = choices(goalie, false);
    expect(selected).toMatchObject({
      paired: true,
      coach: {
        detail: "3g",
        example: { subject: { kind: "scout", goalie: true } },
      },
    });
    expect(selected.lead?.x.players).toBe("1 goalie + 2 skaters");
    expect(
      suggestedSessions(goalie, false, selected).every(
        ({ item }) => item.setup.goalie,
      ),
    ).toBe(true);
    const scrimmage = {
      ...goalie,
      next: { ...goalie.next, kind: "scrimmage" },
    };
    expect(choices(scrimmage, false).lead?.i).toBe(0);
    expect(choices(scrimmage, true).coach?.example?.subject).toEqual({
      kind: "team",
      group: true,
    });
    const spare = { ...data, last: null, next: { ...data.next, role: null } };
    expect(choices(spare, false).coach).toBeUndefined();
  });

  it("starts the ice suggestions in net after a goalie game even without a current assignment", () => {
    const data = state();
    data.evidence.personal = [read("reset")];
    const past = { ...data, next: null, last: null };
    const pick = choices(past, false);
    expect(pick.lead?.x.selectedGoalie).toBe(true);
    expect(
      suggestedSessions(past, false, pick).every((s) => s.item.setup.goalie),
    ).toBe(true);
    expect(
      choices({ ...past, plus: false }, false).lead?.x.selectedGoalie,
    ).toBe(false);
    expect(choices(data, false).lead?.x.selectedGoalie).toBe(false);
    data.practice.plan = {
      people: 1,
      minutes: 24,
      goalie: false,
      small: false,
      basics: false,
      drills: [0, 14],
      participants: [],
    };
    expect(choices(past, false).lead?.i).toBe(0);
  });

  it("keeps the saved solo setup and only shows its active drill with matching cues", () => {
    const data: HoneData = state();
    data.practice.plan = {
      people: 1,
      minutes: 24,
      goalie: false,
      small: false,
      basics: false,
      drills: [0, 14],
      participants: [],
    };
    const selected = choices(data, false);
    expect(selected.paired).toBe(false);
    expect(selected.lead?.x.title).toBe("Carry over the blue line");
    const html = render(data);
    expect(html).toContain("Next step");
    expect(html).toContain("Game prep");
    expect(html).not.toContain("Examples");
    expect(render({ ...data, plus: false })).toContain("Start session");
    const running = exercise(data, "", "skate");
    expect(running).toContain("Drill 1 of 2");
    expect(running).toContain("Carry over the blue line");
    expect(running).toContain("Skater 1");
    expect(running).not.toContain("Skater 2");
    data.practice.plan.people = 2;
    expect(choices(data, false).paired).toBe(true);
    data.practice.plan.small = true;
    expect(render({ ...data, plus: false })).not.toContain("Start session");
  });
  it("keeps a session bookmark separate from the saved plan and supports every named setup", () => {
    const data: HoneData = state();
    data.practice.plan = {
      people: 1,
      minutes: 24,
      goalie: false,
      small: true,
      basics: true,
      drills: [8, 14],
      participants: [],
    };
    const before = structuredClone(data.practice);
    const suggestions = suggestedSessions(data, false, choices(data, false));
    expect(suggestions.length).toBeGreaterThan(0);
    for (const { item } of suggestions) {
      expect(item.setup.people).toBe(1);
      expect(item.setup.minutes).toBeLessThanOrEqual(24);
      expect(
        item.drills.every(
          (i) => !!data.practice.plan && fitsSession(i, data.practice.plan),
        ),
      ).toBe(true);
    }
    for (const [i, session] of quickSessions.entries()) {
      const detail = String(i);
      expect(honeEntry({ section: "sessions", detail })).toEqual({
        page: "sessions",
        detail,
      });
      const view = exercise(data, detail)
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ");
      expect(view).toContain(session.title);
      expect(view).toContain(
        groupWord(session.setup.people, session.setup.goalie),
      );
      expect(view).toContain("Start session");
    }
    for (const detail of ["", "-1", "01", "100", "1g", "2.0"])
      expect(exercise(data, detail)).toContain("OnIce Training");
    expect(data.practice).toEqual(before);
  });
});

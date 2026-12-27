import { isValidElement, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Button } from "../../../../packages/ui/src";
import {
  opportunities,
  studyCards,
} from "../../../../src/team/coaching/learning-options";
import type { Opportunity } from "../../../../src/team/coaching/learning-types";
import type { ReplayHighlight } from "../../../../src/team/coaching/replay-highlights";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import type { Book } from "../../../../src/team/coaching/study-library";
import { type HubData, honeHistory, type ReplayReturn } from "../data";
import { learningVisit } from "../learning";
import { currentStudy, filmPractice, replayLessons } from "./film-practice";
import { highlightId } from "./game-log";
import { Replays } from "./index";
import { Player } from "./player";
import type { ViewProps } from "./viewer";

vi.hoisted(() =>
  vi.stubGlobal("location", new URL("https://sharpen.example/")),
);
vi.mock("../../../../packages/ui/src", async (original) => {
  const ui = await original<typeof import("../../../../packages/ui/src")>();
  return { ...ui, Button: vi.fn(ui.Button) };
});

vi.mock("./motion-chart.css?url", () => ({ default: "/chart.css" }));
vi.mock("./surface.css?url", () => ({ default: "/surface.css" }));
vi.mock("../../../shell/styles", () => ({ Styles: () => null }));
vi.mock("../../../shell/stage", () => ({ useTop: () => {} }));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));

// Only replace the asynchronous file reader. Use the actual replay, study
// projection, controls and history for every outbound and return visit.
vi.mock("./viewer", () => ({
  Viewer: (props: ViewProps) => (
    <Player
      {...props}
      index={{
        version: 1,
        seconds: 20,
        parts: [{ index: 0, start: 0, seconds: 20 }],
      }}
      plays={props.session ? [play, { ...play }] : []}
      highlights={[shot, goal]}
      load={async () => {
        throw Error("Unexpected film request");
      }}
      unavailable={vi.fn()}
    />
  ),
}));

const play: ReplayPlay = {
  start: 0,
  end: 15,
  title: "First option",
  focus: "Receiver",
  cue: "Look inside.",
  counter: "Stay low.",
  limit: "One angle.",
  drill: 1,
  count: 3,
  rep: "First pass to the open stick.",
  steps: [0, 5.5, 9.125].map((seconds) => ({
    seconds,
    title: "Stop",
    read: "Look",
    action: "Pass",
    marks: [],
  })),
};
const shot: ReplayHighlight = {
  kind: "shot",
  before: 4.25,
  at: 5.5,
  after: 9.125,
};
const goal: ReplayHighlight = { ...shot, kind: "goal" };
const session: Scrimmage = {
  date: "2030-01-01",
  startsAt: 1000,
  endsAt: 1020,
  rink: "Rink",
  opponent: "South",
  offensive: 0,
  goals: [],
  skaters: [
    {
      number: 0,
      role: "skater",
      url: "",
      seconds: 12,
      shifts: 1,
      longest: 12,
      goalsFor: 0,
      goalsAgainst: 0,
      partners: [],
      shiftStarts: [0],
      shiftSeconds: [12],
    },
  ],
};
const game = {
  id: "game-reel",
  game: "fixture",
  opponent: "North",
  startsAt: 100,
  seconds: 20,
};
const archive = `scrimmage-${session.date}`;
const book: Book = {
  source: archive,
  game: archive,
  title: "Scrimmage",
  startsAt: session.startsAt,
  session,
  edition: 1,
  highlights: [shot, goal],
  plays: [0, 1].map((index) => ({ ...play, index, step: 1, at: 5.5 })),
};
const skates = studyCards(book, false);
const competition = studyCards(
  { ...book, source: game.id, game: game.game, session: undefined, plays: [] },
  false,
);
function data(cards: Opportunity[]): HubData {
  return {
    guildId: "g",
    csrf: "",
    team: "t",
    name: "Team",
    now: 2000,
    hone: true,
    plus: true,
    next: null,
    last: null,
    replays: [game],
    scrimmages: { sessions: [session] },
    practice: {
      self: { id: "self", name: "Skater" },
      roster: [],
      plan: null,
      revision: 1,
      favorites: [],
      priorities: [],
      log: [],
      shared: [],
    },
    learning: { cards },
  };
}

function render(bookmark: ReplayReturn, input: HubData, staff = false) {
  const practice = vi.fn(),
    learn = vi.fn();
  vi.mocked(Button).mockClear();
  const html = renderToStaticMarkup(
    <Replays
      data={input}
      staff={staff}
      scrimmage={bookmark.game === session.date}
      initialGame={bookmark.game}
      at={bookmark.at}
      number="0"
      bookmark={bookmark}
      practice={practice}
      learn={learn}
      onBack={vi.fn()}
    />,
  );
  const click = (name: string) => {
    const matches = vi
      .mocked(Button)
      .mock.calls.filter(([{ children }]) =>
        [children]
          .flat()
          .some(
            (part) =>
              part === name ||
              (isValidElement<{ children?: unknown }>(part) &&
                part.props.children === name),
          ),
      );
    expect(matches, name).toHaveLength(1);
    matches[0]?.[0].onClick?.({} as MouseEvent<HTMLButtonElement>);
  };
  return { html, practice, learn, click };
}

describe("Practice from an authorized replay", () => {
  it("starts only the selected teaching play and preserves a real stop on return", () => {
    const card = skates[1];
    const jump = card?.samples[0]?.jump;
    if (!card || !jump) throw Error();
    const position = learningVisit(jump, card.id).bookmark;
    if (!position) throw Error();
    const lessons = replayLessons(data(skates), false, archive);
    const valid = (p: ReplayReturn, target = play) =>
      currentStudy(p, lessons, [play, target], []);
    expect(valid(position)).toBe(true);
    expect(valid({ ...position, playIndex: 0 })).toBe(false);
    expect(valid({ ...position, step: 2, at: 9.125 })).toBe(false);
    expect(valid({ ...position, at: position.at + 0.000001 })).toBe(false);
    expect(valid({ ...position, study: "replaced" })).toBe(false);
    expect(
      currentStudy(
        position,
        { ...lessons, cards: [card, card] },
        [play, play],
        [],
      ),
    ).toBe(false);
    const stop = { ...position, paused: true as const, step: 2, at: 9.125 };
    expect(valid(stop)).toBe(true);
    expect(valid({ ...stop, at: 0 })).toBe(false);
    for (const edited of [
      { ...play, title: "New cue" },
      { ...play, count: 2 },
      { ...play, drill: 0 },
      { ...play, rep: "A different drill" },
    ]) {
      expect(valid(position, edited)).toBe(false);
      expect(valid(stop, edited)).toBe(false);
    }
    expect(currentStudy(position, lessons, undefined, [])).toBe(false);
    expect(currentStudy(undefined, undefined, undefined, undefined)).toBe(true);
  });

  it("requires an exact highlight even when the same clock has a second event", () => {
    const card = skates.find((c) => c.kind === "goal");
    const jump = card?.samples[0]?.jump;
    if (!card || !jump) throw Error();
    const position = learningVisit(jump, card.id).bookmark;
    if (!position) throw Error();
    const lessons = replayLessons(data(skates), false, archive);
    const valid = (p: ReplayReturn, items = [shot, goal]) =>
      currentStudy(p, lessons, [], items);
    expect(valid(position)).toBe(true);
    expect(valid(position, [shot])).toBe(false);
    expect(valid({ ...position, read: highlightId(shot) })).toBe(false);
    expect(valid({ ...position, at: goal.before })).toBe(false);
    expect(valid({ ...position, paused: true, at: goal.before })).toBe(true);
    expect(valid({ ...position, paused: true, at: goal.before }, [shot])).toBe(
      false,
    );
    expect(
      valid({
        ...position,
        paused: true,
        read: highlightId(shot),
        at: shot.after,
      }),
    ).toBe(true);
    expect(valid({ ...position, paused: true, study: "earlier-edition" })).toBe(
      false,
    );
  });

  it("keeps the authored setup, play index and actual step, even with an identical lead-in and cue", () => {
    const selected = skates[1];
    const jump = selected?.samples[0]?.jump;
    if (!jump) throw Error();
    const entry = learningVisit(jump);
    expect(entry.bookmark).toEqual({
      game: session.date,
      at: 5.5,
      start: 0,
      playIndex: 1,
      step: 1,
    });
    const position = {
      ...entry.bookmark,
      game: session.date,
      at: 9.125,
      step: 2,
      shift: 0,
      eventFilter: "coach",
    };
    const { practice, learn, click, html } = render(position, data(skates));
    expect(html).toContain(play.rep);
    expect(html).toContain('aria-label="Film"');
    expect(html.match(/Practice from film/g)).toHaveLength(1);
    click("Low outlet");
    click("Practice from film");
    expect(practice.mock.calls).toEqual([
      [1, "3s", { ...position, paused: true }],
    ]);
    expect(learn.mock.calls).toEqual([
      [selected?.id, { ...position, paused: true }],
    ]);
    const stack = honeHistory([{ ...entry, detail: "0" }], {
      page: "focus",
      detail: selected.id,
      fromReplay: position,
    });
    expect(honeHistory(stack, "back")[0]).toMatchObject({
      detail: "0",
      bookmark: position,
      at: 9.125,
    });
  });

  it("restores the highlighted event on its after-frame, separate from a goal at the same instant", () => {
    expect(highlightId({ kind: "shot", at: shot.at })).toBe(
      "highlight-shot-5.5",
    );
    const position = {
      game: game.id,
      at: shot.after,
      read: highlightId(shot),
      eventFilter: "moves",
    };
    const { practice, learn, click, html } = render(
      position,
      data(competition),
    );
    expect(html).toContain("Watch highlight");
    expect(html).toContain('aria-label="Film"');
    expect(html).not.toContain("Catch and release");
    click("Low sweep shot");
    click("Practice from film");
    expect(practice.mock.calls).toEqual([
      [6, "1s", { ...position, paused: true }],
    ]);
    const match = competition.find(
      (c) => c.kind === "shot" && c.role === "skater",
    );
    expect(learn.mock.calls).toEqual([
      [match?.id, { ...position, paused: true }],
    ]);
    const stack = honeHistory([{ page: "replays" }], {
      page: 6,
      detail: "1s",
      fromReplay: position,
    });
    expect(honeHistory(stack, "back")).toEqual([
      { page: "replays", game: game.id, at: shot.after, bookmark: position },
    ]);
  });

  it("never turns a clock jump or a missing bookmark into another selection", () => {
    for (const read of [
      undefined,
      "highlight-save-5.5",
      "highlight-shot-5.500001",
    ]) {
      const { html } = render(
        { game: game.id, at: shot.at, read },
        data(competition),
      );
      expect(html).not.toMatch(
        /Practice from film|Watch highlight|Low sweep shot/,
      );
    }
  });

  it("preserves a coaching read's single drill even when its clip and a highlight coincide", () => {
    const input = data(competition);
    const clip = {
      id: highlightId(shot),
      at: shot.at,
      reel: game.id,
      replay: { start: 3, end: 12 },
      angle: "rink" as const,
      matched: true,
      score: 88,
    };
    const sample = { hits: 1, seen: 2, unclear: 0 };
    input.evidence = {
      personal: [],
      players: [],
      matchups: [],
      scouts: [],
      team: [
        {
          ...sample,
          key: "support",
          games: [
            {
              ...sample,
              id: game.game,
              title: "North",
              at: game.startsAt,
              clips: [clip],
            },
          ],
        },
      ],
    };
    const position = { game: game.id, at: shot.at, read: `${clip.id}/support` };
    const { click, practice, html } = render(position, input);
    expect(html).toContain("retrievals");
    expect(html).not.toMatch(
      /Practice from film|Watch highlight|Low sweep shot/,
    );
    click("Low outlet");
    expect(practice.mock.calls).toEqual([
      [1, "3s", { ...position, paused: true }],
    ]);
  });

  it("keeps a chosen goalie read through playback and practice, without carrying it to a replacement reel", () => {
    const selected = competition.find(
      (c) => c.role === "goalie" && c.kind === "goal",
    );
    const jump = selected?.samples[0]?.jump;
    if (!jump || !selected) throw Error();
    const entry = learningVisit(jump, selected.id);
    const position = entry.bookmark;
    if (!position) throw Error();
    const input = data(competition);
    for (const staff of [true, false]) {
      const view = render(position, input, staff);
      expect(view.html).toContain("Across and set");
      expect(view.html).not.toContain("Catch and release");
      view.click("Practice from film");
      expect(view.learn.mock.calls[0]?.[0]).toBe(selected.id);
    }
    const updated = { game: game.id, read: position.read, at: goal.after };
    const stack = honeHistory([entry], {
      page: "focus",
      detail: selected.id,
      fromReplay: updated,
    });
    const again = honeHistory(stack, "back")[0]?.bookmark;
    expect(again).toMatchObject({ ...updated, study: selected.id });
    if (!again) throw Error();
    expect(render(again, input, true).html).toContain("Across and set");
    const changed = honeHistory([entry], {
      page: "focus",
      detail: selected.id,
      fromReplay: { ...updated, game: "different" },
    });
    expect(changed[0]?.bookmark?.study).toBeUndefined();
    const other = data(competition.filter((c) => c.id !== selected.id));
    expect(render(position, other, true).html).not.toContain("Across and set");
  });

  it.each(["skater", "goalie"] as const)(
    "keeps a full recording of passes available in the %s view",
    (position) => {
      const input = data([]);
      input.practice.position = position;
      const passes: ReplayHighlight[] = Array.from({ length: 104 }, (_, i) => ({
        kind: "pass",
        before: i * 5 + 3,
        at: i * 5 + 4,
        after: i * 5 + 5,
      }));
      const cards = opportunities(input, false, [
        {
          ...book,
          source: game.id,
          game: game.game,
          session: undefined,
          plays: [],
          highlights: passes,
        },
      ]);
      expect(cards).toHaveLength(passes.length);
      expect(cards.every((c) => c.role === position)).toBe(true);
      const lessons = replayLessons(
        { ...input, learning: { cards } },
        false,
        game.id,
        game,
      );
      const last = passes.at(-1);
      expect.assert(last);
      expect(filmPractice(last, lessons)).toMatchObject({
        ice: {
          net: position === "goalie",
          ...(position === "goalie" && { i: 64, detail: "3g" }),
        },
        focus: cards.at(-1)?.id,
      });
      if (position === "goalie") {
        const wrong = { ...last, at: last.at + 0.5 };
        expect(filmPractice(wrong, lessons)).toBeUndefined();
      }
    },
  );

  it("opens the correct role and excludes cards from other games or recordings", () => {
    const input = data(competition);
    const skater = replayLessons(input, false, game.id, game);
    const goalie = replayLessons(
      {
        ...input,
        next: {
          id: "next",
          title: "Next",
          kind: "game",
          opponent: "",
          spot: "Goalie",
          startsAt: 2200,
          endsAt: 2300,
          unit: [],
          official: null,
        },
      },
      false,
      game.id,
      game,
    );
    expect(filmPractice(shot, skater)?.ice.detail).toBe("1s");
    expect(filmPractice(goal, skater)?.ice.detail).toBe("2s");
    expect(filmPractice(shot, goalie)).toMatchObject({
      ice: { i: 45, detail: "2g" },
      focus: competition.find((c) => c.role === "goalie" && c.kind === "shot")
        ?.id,
    });
    expect(filmPractice({ ...shot, kind: "pass" }, goalie)).toBeUndefined();
    const other = replayLessons(input, false, "game-replaced", game);
    const wrong = replayLessons(input, false, game.id, {
      ...game,
      game: "other",
    });
    for (const lessons of [other, wrong]) {
      expect(filmPractice(shot, lessons)?.focus).toBeUndefined();
      expect(filmPractice(shot, lessons)?.ice.detail).toBe("1s");
    }
  });

  it("keeps skater-only history, the current role and staff separate", () => {
    const onlyNet = data(competition.filter((c) => c.role === "goalie"));
    const report = session.skaters[0];
    if (!report) throw Error();
    const goalie = { ...report, role: "goalie" as const };
    expect(replayLessons(onlyNet, true, game.id, game, goalie).cards).toEqual(
      [],
    );
    expect(
      replayLessons(onlyNet, false, game.id, game, goalie).cards,
    ).toHaveLength(2);
    const scheduled = studyCards(
      {
        ...book,
        source: game.id,
        game: game.game,
        session: undefined,
        scrimmage: true,
        plays: [],
      },
      false,
    );
    expect(scheduled.map((c) => [c.role, c.samples[0]?.session])).toEqual([
      ["skater", "scrimmage"],
      ["skater", "scrimmage"],
    ]);
    expect(
      replayLessons(
        onlyNet,
        false,
        game.id,
        { ...game, kind: "scrimmage" },
        goalie,
      ),
    ).toMatchObject({ role: "skater", cards: [] });
    expect(
      replayLessons(data(skates), false, archive, undefined, goalie).role,
    ).toBe("skater");
    expect(
      filmPractice(shot, replayLessons(onlyNet, true, game.id, game))?.focus,
    ).toBeUndefined();
  });

  it("leaves unlisted markers teachable and never manufactures a focus link", () => {
    const position = {
      game: game.id,
      at: goal.before,
      read: highlightId(goal),
    };
    const { practice, click, html } = render(position, data([]));
    click("Catch and release");
    expect(practice.mock.calls).toEqual([
      [6, "2s", { ...position, paused: true }],
    ]);
    expect(html).not.toContain("Practice from film");
    expect(filmPractice({ ...play, drill: 7, count: 2 })).toMatchObject({
      title: "Pass from below the net",
      ice: { i: 7, detail: "2s" },
      focus: undefined,
    });
    expect(filmPractice({ ...play, drill: 0, count: 1 })?.ice.i).toBe(0);
    expect(filmPractice({ ...play, drill: 31 })).toBeUndefined();
    expect(filmPractice({ ...play, count: 0 })).toBeUndefined();
  });

  it("refuses ambiguous and stale cards, private findings and changed practice", () => {
    const card = skates[0];
    if (!card) throw Error();
    const lessons = (...cards: Opportunity[]) =>
      replayLessons(data(cards), true, archive);
    for (const choices of [
      lessons({ ...card, source: "personal" }),
      lessons({ ...card, source: "report" }),
      lessons(card, { ...card, id: "conflict" }),
      lessons({
        ...card,
        lesson: { ...card.lesson, ice: { ...card.lesson.ice, detail: "1s" } },
      }),
    ]) {
      expect(filmPractice(play, choices, 0)).toMatchObject({
        ice: { i: 1, detail: "3s" },
        focus: undefined,
      });
    }
    for (const target of [
      { ...play, rep: "Changed" },
      { ...play, count: 2 },
      {
        ...play,
        steps: play.steps.map((s) => ({ ...s, seconds: s.seconds + 0.000001 })),
      },
    ])
      expect(filmPractice(target, lessons(card), 0)?.focus).toBeUndefined();
  });

  it("removes both actions when either grant is withdrawn", () => {
    for (const changes of [{ hone: false }, { plus: false }]) {
      const { html } = render(
        { game: game.id, at: shot.at, read: highlightId(shot) },
        { ...data(competition), ...changes },
      );
      // The large line is set in two.
      expect(html.replace(/<[^>]*>/g, "")).toContain("No film of this game");
      expect(html).not.toMatch(
        /Practice from film|Low sweep shot|Watch highlight|North/,
      );
    }
  });
});

import type { ComponentProps, MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Button } from "../../../../packages/ui/src";
import type {
  Scrimmage,
  ScrimmageHistory,
  ScrimmageSkater,
} from "../../../../src/team/coaching/scrimmage-types";
import { scrimmageFixture } from "../../../../test/scrimmage-fixture";
import { EventRink } from "../../../rinks/event";
import { Scrimmages } from "./index";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({ game: "stale", player: "another", team: "other" }),
  Link: ({
    to,
    search,
    children,
  }: {
    to: string;
    search: object;
    children: string;
  }) => (
    <a href={to} data-context={Object.keys(search).join(",")}>
      {children}
    </a>
  ),
}));

vi.mock("./scrimmages.css?url", () => ({ default: "/scrimmages.css" }));
vi.mock("./link.css?url", () => ({ default: "/link.css" }));
vi.mock("../../../rinks/event", () => ({ EventRink: vi.fn(() => null) }));
vi.mock("../../../../packages/ui/src", async (original) => {
  const ui = await original<typeof import("../../../../packages/ui/src")>();
  return { ...ui, Button: vi.fn(ui.Button) };
});

function session(date: string): Scrimmage {
  const startsAt = Date.parse(`${date}T17:05:00-08:00`) / 1000;
  const skater: ScrimmageSkater = {
    number: 7,
    role: "skater",
    url: "",
    seconds: 89,
    shifts: 2,
    longest: 49,
    goalsFor: 1,
    goalsAgainst: 0,
    shiftStarts: [0, 123],
    shiftSeconds: [40, 49],
    estimatedEdges: 1,
    located: 76,
    offensive: 25,
    defensive: 45,
    partners: [
      { number: 7, seconds: 89 },
      { number: 0, seconds: 68 },
      { number: 8, seconds: 95 },
    ],
  };
  return {
    date,
    startsAt,
    endsAt: startsAt + 900,
    rink: "Test rink",
    opponent: "Visitors",
    offensive: 37,
    goals: [
      { at: 400, forTeam: true },
      { at: 24, forTeam: true },
      { at: 67, forTeam: false },
    ],
    skaters: [
      skater,
      { ...skater, number: 0, partners: [], estimatedEdges: 0 },
    ],
    links: [],
  };
}

function fixture(): ScrimmageHistory {
  return {
    sessions: [
      session("2030-02-10"),
      session("2030-02-03"),
      session("2030-01-27"),
      session("2030-01-20"),
      session("2030-01-13"),
      session("2030-01-06"),
    ],
    roster: [{ id: "test-person", name: "Skater A", number: "7" }],
    version: "test-version",
  };
}

function render({
  replay,
  ...props
}: Partial<ComponentProps<typeof Scrimmages>> & {
  replay?: (date: string, at: number, number?: number, shift?: number) => void;
} = {}) {
  vi.mocked(Button).mockClear();
  return renderToStaticMarkup(
    <Scrimmages
      history={fixture()}
      onBack={vi.fn()}
      busy={false}
      staff={false}
      write={vi.fn()}
      openResource={(from, to) => {
        const { game, detail, at, bookmark } = to;
        expect([to.page, game, detail]).toEqual([
          "scrimmages",
          from.game,
          from.detail,
        ]);
        if (!game || at === undefined) throw Error("No replay");
        const jersey = detail ? Number(detail) : undefined;
        expect(!!to.playerView).toBe(jersey !== undefined);
        if (bookmark) {
          expect(bookmark).toMatchObject({ game, at });
          replay?.(game, at, jersey, bookmark.shift);
        } else replay?.(game, at, jersey);
      }}
      {...props}
    />,
  );
}

function watch(label: string) {
  const buttons = vi
    .mocked(Button)
    .mock.calls.filter(([props]) => props["aria-label"] === label);
  expect(buttons).toHaveLength(1);
  const props = buttons[0]?.[0];
  if (!props?.onClick || props.disabled) throw Error(label);
  props.onClick({} as MouseEvent<HTMLButtonElement>);
}

describe("Scrimmage reports", () => {
  it.each([false, true])(
    "passes only the selected report's verified venue and sheet to the guide (staff %s)",
    (staff) => {
      const verified = {
        ...session("2030-02-10"),
        venue: "Kraken Community Iceplex",
        rink: "Virginia Mason Franciscan Health Rink",
      };
      const other = session("2030-02-03");
      const history = { ...fixture(), sessions: [verified, other] };
      const map = vi.mocked(EventRink);
      map.mockClear();
      const html = render({ history, staff, initialDate: verified.date });
      expect(map).toHaveBeenCalledOnce();
      expect(map.mock.calls[0]?.[0]).toEqual({
        rink: verified.venue,
        surface: verified.rink,
      });
      expect(html).not.toContain(verified.rink);
      map.mockClear();
      expect(render({ history, staff, initialDate: other.date })).toContain(
        other.rink,
      );
      expect(render({ history, staff, initialDate: "2032-01-04" })).toContain(
        "Scrimmage unavailable.",
      );
      expect(map).not.toHaveBeenCalled();
    },
  );

  it("opens the viewer's existing profile match without carrying film or team selections", () => {
    const history = { ...fixture(), reviewRoster: true as const };
    const html = render({ history, guild: "server" });
    expect(html).toContain(
      'href="/apps/player/profile" data-context="guild">Review my roster match',
    );
    expect(render({ history, guild: "server", staff: true })).not.toContain(
      "Review my roster match",
    );
    expect(render({ guild: "server" })).not.toContain("Review my roster match");
  });

  it("opens the newest Sunday in Pacific time with one replay and one jump per goal", () => {
    const replay = vi.fn();
    const html = render({ replay }).replaceAll("\u00a0", " ");
    expect(html).toContain('aria-label="Back"');
    expect(html).toContain("Scrimmage date");
    expect(html.match(/<option value="2030-/g)).toHaveLength(6);
    expect(html).toContain('value="2030-02-10" selected=""');
    expect(html).toContain("Test rink · 5:05 PM–5:20 PM PT");
    expect(html).toMatch(
      /Video score.*2–1.*Length.*15:00.*Skater time in their zone.*37%/,
    );
    expect(html.match(/<button[^>]*aria-label="Watch /g)).toHaveLength(4);
    expect(html).toContain('aria-label="Jump to goals"');
    expect(html).toMatch(
      /1–0.*0:24 · For.*1–1.*1:07 · Against.*2–1.*6:40 · For/,
    );
    expect(html).not.toMatch(
      /Link player|Unlink|<a\b|<iframe|<video|Official stats|Possession|Skater A|Video estimates/,
    );
    expect(html.indexOf("Jersey #0")).toBeLessThan(html.indexOf("Jersey #7"));
    expect(replay).not.toHaveBeenCalled();
    watch("Watch replay");
    watch("Watch goal 1");
    watch("Watch goal 3");
    expect(replay.mock.calls).toEqual([
      ["2030-02-10", 0, undefined],
      ["2030-02-10", 24, undefined],
      ["2030-02-10", 400, undefined],
    ]);
  });

  it("shows only dated observations for a number, with no account inferred from the roster", () => {
    const history = fixture();
    const [latest, older, missing] = history.sessions;
    if (!latest || !older || !missing) throw Error();
    missing.skaters = missing.skaters.filter((s) => s.number !== 7);
    latest.links = [{ number: 7, personId: "test-person" }];
    const replay = vi.fn();
    const html = render({
      history,
      replay,
      initialDate: older.date,
      initialNumber: "7",
    });
    expect(html).toContain('aria-label="Jersey #7 by date"');
    expect(html).toContain("Compare dates");
    expect(html).toContain('aria-current="date"');
    expect(html.split("Compare dates")[1]).not.toContain("Jan 27");
    expect(html).toContain('value="2030-02-03" selected=""');
    expect(html).toMatch(/Ice time.*1:29.*Average.*0:45.*Longest.*0:49/);
    expect(html).toContain("On-ice goals · 1 for · 0 against");
    expect(html).toContain("1 estimated start or end");
    expect(html).toContain("76% of ice time located");
    expect(html).toMatch(/Zone time.*Offensive.*25%.*Defensive.*45%/);
    expect(html).toContain('aria-valuetext="1:08"');
    expect(html.match(/<meter /g)).toHaveLength(1);
    expect(html).not.toMatch(
      /Neutral|Unlink|Link player|Skater A|test-person|test-version|Possession|Points|Assists|Goalie|Official/,
    );
    expect(html).toContain("2:03 · 0:49 long");
    expect(html.match(/<button[^>]*aria-label="Watch /g)).toHaveLength(6);
    watch("Watch shift 1");
    watch("Watch shift 2");
    watch("Watch goal 2");
    expect(replay.mock.calls).toEqual([
      [older.date, 0, 7, 0],
      [older.date, 123, 7, 1],
      [older.date, 67, 7],
    ]);
  });

  it("shows the goal clock and reported jerseys separately from the playback lead-in", () => {
    const s = session("2030-01-06");
    s.goals = [
      { at: 50, watchAt: 38.6, forTeam: true, onIce: [0, 7], unmatched: 1 },
      { at: 99, watchAt: 0, forTeam: false, unmatched: 2 },
      { at: 105, forTeam: true },
    ];
    const replay = vi.fn();
    const html = render({
      history: { sessions: [s] },
      initialNumber: "0",
      replay,
    });
    expect(html).toContain("0:50 · For");
    expect(html).toContain("1:39 · Against");
    expect(html).toContain("On ice · #0, #7, 1 unidentified");
    expect(html).toContain("On ice · 2 unidentified");
    expect(html.match(/On ice · /g)).toHaveLength(2);
    expect(html).not.toMatch(/scored|assist|credit|Skater A/);
    watch("Watch replay");
    watch("Watch goal 1");
    watch("Watch goal 2");
    watch("Watch goal 3");
    watch("Watch shift 2");
    expect(replay.mock.calls).toEqual([
      [s.date, 0, 0],
      [s.date, 38.6, 0],
      [s.date, 0, 0],
      [s.date, 105, 0],
      [s.date, 123, 0, 1],
    ]);
  });

  it("compares only the viewer's confirmed dates across number changes and returns from a shift in place", () => {
    const latest = { ...session("2030-01-20"), myNumber: 7, myColor: 14 };
    const previous = { ...session("2030-01-06"), myNumber: 0, myColor: 14 };
    const history = { sessions: [latest, session("2030-01-13"), previous] };
    const openResource = vi.fn();
    const html = render({ history, openResource, resource: "clip-1" });
    expect(html).toContain("My scrimmages by date");
    expect(html).toContain("#7 · Light blue");
    const compare = html.split('aria-label="My scrimmages by date"')[1];
    expect(compare).toContain("2030 · #0");
    expect(compare).not.toContain("Jan 13");
    watch("Watch shift 1");
    expect(openResource).toHaveBeenCalledWith(
      { game: latest.date, detail: "7", resource: "clip-1", followMine: true },
      {
        page: "scrimmages",
        game: latest.date,
        detail: "7",
        at: 0,
        playerView: true,
        bookmark: { game: latest.date, at: 0, shift: 0 },
      },
    );
    const removed = render({
      history,
      initialFollow: true,
      initialDate: "2030-01-13",
      initialNumber: "7",
    });
    expect(removed).not.toContain("Video estimates");
    const changed = render({
      history,
      initialFollow: true,
      initialDate: previous.date,
      initialNumber: "7",
    });
    expect(changed).toContain("#0 · Light blue");
  });

  it("moves only the viewer's dated jersey ahead of all other choices and on-ice numbers", () => {
    const sessionA = session("2030-01-06");
    const sessionB = session("2030-01-05");
    sessionA.myNumber = 7;
    for (const s of [sessionA, sessionB])
      s.goals = [{ at: 37, forTeam: true, onIce: [0, 8, 7] }];
    const history = { sessions: [sessionA, sessionB] };
    const html = render({ history, initialNumber: "" });
    expect(html.indexOf("Jersey #7 · you")).toBeGreaterThan(-1);
    expect(html.indexOf("Jersey #7 · you")).toBeLessThan(
      html.indexOf("Jersey #0"),
    );
    expect(html.indexOf('value="7"')).toBeLessThan(html.indexOf('value="0"'));
    expect(html).toContain("On ice · <strong>#7</strong>, #0, #8");
    expect(sessionA.goals[0]?.onIce).toEqual([0, 8, 7]);
    const older = render({
      history,
      initialDate: sessionB.date,
      initialNumber: "7",
    });
    expect(older).toContain("On ice · #0, #8, #7");
  });
  it("accepts a confirmed zero jersey without treating 00 as its identity", () => {
    const s = { ...session("2030-01-06"), myNumber: 0 };
    const history = { sessions: [s] };
    const replay = vi.fn();
    const html = render({ history, replay });
    expect(html).toContain('value="0" selected=""');
    expect(html).toContain("Video estimates");
    expect(html).not.toMatch(
      /Compare dates|estimated start|Shared ice|Link player/,
    );
    watch("Watch replay");
    expect(render({ history, replay, initialNumber: "00" })).not.toContain(
      "Video estimates",
    );
    watch("Watch replay");
    const stale = render({
      history,
      replay,
      initialDate: "2029-01-01",
      initialNumber: "0",
    });
    expect(stale).toContain("Scrimmage unavailable.");
    expect(stale).toContain("Choose a scrimmage");
    expect(stale).not.toMatch(/Video estimates|Watch replay/);
    expect(replay.mock.calls).toEqual([
      [s.date, 0, 0],
      [s.date, 0, undefined],
    ]);
  });

  it("shows the assignment control only on a staff detail with data for that date", () => {
    const history = fixture();
    const [s] = history.sessions;
    if (!s) throw Error();
    expect(render({ history, staff: true })).not.toContain("Link player");
    expect(render({ history, staff: true, initialNumber: "7" })).toContain(
      'aria-label="Link player to #7"',
    );
    s.links = [{ number: 7, personId: "test-person" }];
    expect(render({ history, initialNumber: "7" })).not.toContain("Skater A");
    const staff = render({
      history,
      initialNumber: "7",
      staff: true,
      busy: true,
    });
    expect(staff).toContain('aria-label="Unlink Skater A from #7"');
    expect(staff.match(/<select[^>]*disabled/g)).toHaveLength(2);
    expect(
      staff.match(/<button[^>]*aria-label="Watch [^>]*disabled/g),
    ).toHaveLength(6);
    expect(
      render({ history: { sessions: [s] }, initialNumber: "7", staff: true }),
    ).not.toContain("Unlink");
  });

  it("keeps playback and reports in the app for staff and players on all six dates", () => {
    const history = fixture();
    for (const staff of [false, true]) {
      for (const { date } of history.sessions) {
        const replay = vi.fn();
        const html = render({
          history,
          staff,
          replay,
          initialDate: date,
          initialNumber: "7",
        });
        expect(html).not.toMatch(
          /<a\b|<iframe|<video|target="_blank"|Open report|from faceoff/,
        );
        expect(html).toContain("Video estimates");
        watch("Watch replay");
        expect(replay.mock.calls).toEqual([[date, 0, 7]]);
      }
    }
  });

  it("ignores legacy camera offsets and report links even on a matching jersey", () => {
    const s = scrimmageFixture("2025-01-12");
    const replay = vi.fn();
    const html = render({
      history: { sessions: [s] },
      initialNumber: "0",
      replay,
    });
    expect(html).toContain("Video estimates");
    expect(html).not.toMatch(/<a\b|Open report|target="_blank"/);
    watch("Watch replay");
    watch("Watch goal 1");
    watch("Watch shift 2");
    expect(replay.mock.calls).toEqual([
      [s.date, 0, 0],
      [s.date, 30, 0],
      [s.date, 210, 0, 1],
    ]);
  });

  it("keeps the team view usable without a jersey report or goals", () => {
    const s = { ...session("2030-01-06"), goals: [], skaters: [] };
    const html = render({
      history: { sessions: [s] },
      initialNumber: "7",
      staff: true,
    });
    expect(html).toContain("0–0");
    expect(html).toContain("No jersey reports.");
    expect(html).toContain('aria-label="Watch replay"');
    expect(html).not.toMatch(
      /Watch goal|Watch shift|Jump to goals|Link player/,
    );
    const empty = render({ history: { sessions: [] } });
    expect(empty).toContain("No scrimmages yet.");
    expect(empty).not.toContain("Watch replay");
  });
});

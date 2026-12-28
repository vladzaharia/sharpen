import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, MouseEvent, ReactNode } from "react";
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
import { ByDate } from "./dates";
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

vi.mock("../../../shell/stage", async (actual) => ({
  ...(await actual<typeof import("../../../shell/stage")>()),
  useTop: vi.fn(),
}));
vi.mock("../../../offline/signal", async (actual) => ({
  ...(await actual<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true, waiting: 0, retry: async () => true }),
}));
vi.mock("./scrim.css?url", () => ({ default: "/scrim.css" }));
vi.mock("../review/frame.css?url", () => ({ default: "/frame.css" }));
vi.mock("../replay/rink.css?url", () => ({ default: "/rink.css" }));
vi.mock("../prep.css?url", () => ({ default: "/prep.css" }));
vi.mock("../prep-mine.css?url", () => ({ default: "/prep-mine.css" }));
vi.mock("../film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("../film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("../replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../../../shell/side", () => ({
  Task: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
}));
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
  replay?: (date: string, at: number, number?: number) => void;
} = {}) {
  vi.mocked(Button).mockClear();
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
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
          expect(bookmark).toBeUndefined();
          replay?.(game, at, jersey);
        }}
        {...props}
      />
    </QueryClientProvider>,
  );
}

function watch() {
  const buttons = vi
    .mocked(Button)
    .mock.calls.filter(
      ([props]) =>
        Array.isArray(props.children) &&
        props.children.includes(" Watch replay"),
    );
  expect(buttons).toHaveLength(1);
  const props = buttons[0]?.[0];
  if (!props?.onClick || props.disabled) throw Error("Watch replay");
  props.onClick({} as MouseEvent<HTMLButtonElement>);
}

/** What a reader sees, without the marks around it. */
function words(html: string) {
  return html
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll("\u00a0", " ")
    .replaceAll(/\s+/g, " ");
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
        "Scrimmage, Sun",
      );
      expect(
        words(render({ history, staff, initialDate: "2032-01-04" })),
      ).toContain("Scrimmage unavailable");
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

  it("opens the newest Sunday in Pacific time on the team's evening", () => {
    const replay = vi.fn();
    const html = render({ replay });
    const text = words(html);
    expect(html).toMatch(
      /aria-label="Scrimmage, Sun,? Feb 10" aria-haspopup="dialog"/,
    );
    expect(text).toContain("2–1 vs Visitors");
    expect(text).toMatch(/Time in Visitors’ end 37%.*Length 15:00/);
    expect(html.match(/aria-label="Watch goal /g)).toHaveLength(3);
    expect(html.indexOf('aria-label="#0"')).toBeLessThan(
      html.indexOf('aria-label="#7"'),
    );
    expect(html).not.toMatch(
      /Link player|Unlink|Not linked|<a\b|<iframe|<video|Official stats|Possession|Skater A/,
    );
    expect(replay).not.toHaveBeenCalled();
    watch();
    expect(replay.mock.calls).toEqual([["2030-02-10", 0, undefined]]);
  });

  it("shows only dated observations for a number, with no account inferred from the roster", () => {
    const history = fixture();
    const [latest, older] = history.sessions;
    if (!latest || !older) throw Error();
    latest.links = [{ number: 7, personId: "test-person" }];
    const html = render({
      history,
      initialDate: older.date,
      initialNumber: "7",
    });
    const text = words(html);
    expect(text).toContain("Compare dates");
    expect(text).toMatch(
      /On the ice 1:29 .*Shifts 2 Average 0:45 Longest 0:49 Goals while on 1–0/,
    );
    expect(text).toContain("1 start or end is estimated");
    expect(text).not.toContain("seen on film");
    expect(text).toMatch(/25 % Their end .*45 % Our end/);
    expect(html).toContain('aria-label="#0, 1:08"');
    expect(html.match(/aria-label="Watch shift /g)).toHaveLength(2);
    expect(html).not.toMatch(
      /Unlink|Link player|Skater A|test-person|test-version|Possession|Points|Assists|Goalie|Official/,
    );
  });

  it("says who was on for a goal, and how many were not found", () => {
    const s = session("2030-01-06");
    s.goals = [
      { at: 50, watchAt: 38.6, forTeam: true, onIce: [0, 7], unmatched: 1 },
      { at: 99, watchAt: 0, forTeam: false, unmatched: 2 },
      { at: 105, forTeam: true },
    ];
    const html = render({ history: { sessions: [s] } });
    const text = words(html);
    expect(text).toMatch(/1–0 0:50 .*1–1 1:39 .*2–1 1:45 /);
    expect(text.replaceAll(" ,", ",")).toContain(
      "On the ice, #0, #7, 1 not found",
    );
    expect(text).toContain("On the ice, 2 not found");
    expect(html).not.toMatch(/scored|assist|credit|Skater A/);
  });

  it("compares only the viewer's confirmed dates across number changes", () => {
    const latest = { ...session("2030-01-20"), myNumber: 7, myColor: 14 };
    const previous = { ...session("2030-01-06"), myNumber: 0, myColor: 14 };
    const history = { sessions: [latest, session("2030-01-13"), previous] };
    const openResource = vi.fn();
    const html = render({ history, openResource, resource: "clip-1" });
    expect(html).toContain(
      '<section class="hone-scrim__person" aria-label="You"',
    );
    expect(html).toContain("Compare dates");
    watch();
    expect(openResource).toHaveBeenCalledWith(
      { game: latest.date, detail: "7", resource: "clip-1", followMine: true },
      {
        page: "scrimmages",
        game: latest.date,
        detail: "7",
        at: 0,
        playerView: true,
      },
    );
    const removed = render({
      history,
      initialFollow: true,
      initialDate: "2030-01-13",
      initialNumber: "7",
    });
    expect(removed).toContain('class="hone-scrim__person" aria-label="Team"');
    const changed = render({
      history,
      initialFollow: true,
      initialDate: previous.date,
      initialNumber: "7",
    });
    expect(changed).toMatch(/data-number="0" data-me="" aria-pressed="true"/);
    expect(changed).toContain('class="hone-scrim__person" aria-label="You"');
    const rows = renderToStaticMarkup(
      <ByDate
        rows={[latest, previous].flatMap((s) => {
          const skater = s.skaters.find((x) => x.number === s.myNumber);
          return skater ? [{ session: s, skater }] : [];
        })}
        number={7}
        mine
        current={latest.date}
        busy={false}
        choose={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(rows).toContain("You, by date");
    expect(rows.match(/aria-current="date"/g)).toHaveLength(1);
    expect(words(rows)).toMatch(/Jan 20 .*Jan 6/);
  });

  it("moves only the viewer's dated jersey ahead of all other choices and on-ice numbers", () => {
    const sessionA = session("2030-01-06");
    const sessionB = session("2030-01-05");
    sessionA.myNumber = 7;
    for (const s of [sessionA, sessionB])
      s.goals = [{ at: 37, forTeam: true, onIce: [0, 8, 7] }];
    const history = { sessions: [sessionA, sessionB] };
    const on = (html: string) =>
      words(html)
        .replaceAll(" ,", ",")
        .match(/On the ice, ([#\d, ]+\d)/)?.[1];
    const html = render({ history, initialNumber: "" });
    const row = html.slice(html.indexOf('class="hone-scrim__numbers"'));
    expect(row.indexOf('data-number="7"')).toBeGreaterThan(-1);
    expect(row.indexOf('data-number="7"')).toBeLessThan(
      row.indexOf('data-number="0"'),
    );
    expect(html).toContain("<strong>#7</strong>");
    expect(on(html)).toBe("#7, #0, #8");
    expect(sessionA.goals[0]?.onIce).toEqual([0, 8, 7]);
    const older = render({
      history,
      initialDate: sessionB.date,
      initialNumber: "",
    });
    expect(on(older)).toBe("#0, #8, #7");
  });

  it("accepts a confirmed zero jersey without treating 00 as its identity", () => {
    const s = { ...session("2030-01-06"), myNumber: 0 };
    const history = { sessions: [s] };
    const replay = vi.fn();
    const html = render({ history, replay });
    expect(html).toContain('class="hone-scrim__person" aria-label="You"');
    expect(html).not.toMatch(/Compare dates|estimated|Shared ice|Link player/);
    watch();
    expect(render({ history, replay, initialNumber: "00" })).toContain(
      'class="hone-scrim__person" aria-label="Team"',
    );
    watch();
    const stale = render({
      history,
      replay,
      initialDate: "2029-01-01",
      initialNumber: "0",
    });
    expect(words(stale)).toContain("Scrimmage unavailable");
    expect(stale).toContain("Other dates");
    expect(stale).not.toMatch(/hone-scrim__person|Watch replay/);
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
    expect(staff.match(/<button[^>]*aria-label="Watch [^>]*>/g)).toHaveLength(
      2,
    );
    expect(staff).not.toMatch(
      /<button(?![^>]*disabled)[^>]*aria-label="(?:Watch|Unlink|#|Scrimmage,)/,
    );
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
        watch();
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
    expect(html).toContain('class="hone-scrim__person" aria-label="#0"');
    expect(html).not.toMatch(/<a\b|Open report|target="_blank"/);
    expect(words(html)).toMatch(/Shifts? 1 .* 2 3:30 /);
    watch();
    expect(replay.mock.calls).toEqual([[s.date, 0, 0]]);
  });

  it("keeps the team view usable without a jersey report or goals", () => {
    const s = { ...session("2030-01-06"), goals: [], skaters: [] };
    const html = render({
      history: { sessions: [s] },
      initialNumber: "7",
      staff: true,
    });
    expect(html).toContain("0–0");
    expect(html).toContain("No jerseys found");
    expect(html).toContain("Watch replay");
    expect(html).not.toMatch(
      /Watch goal|Watch shift|Previous goal|Moments|Link player/,
    );
    const empty = render({ history: { sessions: [] } });
    expect(words(empty)).toContain("No scrimmage on film yet");
    expect(empty).not.toMatch(/Watch replay|Other dates/);
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  clock,
  dayState,
  OverviewDay,
  type OverviewGame,
  type OverviewGames,
  todoRows,
} from "../web/overview";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
    className,
  }: {
    to: string;
    params?: Record<string, string>;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a
      className={className}
      href={Object.entries(params ?? {}).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
    >
      {children}
    </a>
  ),
  useSearch: () => ({}),
}));
vi.mock("../web/client", () => ({ get: vi.fn(), workspaceKey: () => [] }));
vi.mock("../web/workspace", () => ({
  scopedSearch: () => ({}),
  useTeamOverview: () => ({}),
  useWorkspace: () => ({ guild: "g" }),
}));

const game = (id: string, extra: Partial<OverviewGame> = {}): OverviewGame => ({
  id,
  teamId: "t1",
  startsAt: 0,
  date: "2030-01-01",
  time: "21:30",
  opponent: "Northshore",
  rink: "Kirkland · Rink 2",
  lockerRoom: "3",
  jersey: "dark",
  kind: "game",
  counts: { in: 12, maybe: 1, out: 3, noReply: 4 },
  lineup: "published",
  postFailed: false,
  ...extra,
});
const base = (games: OverviewGame[]): OverviewGames => ({
  today: "2030-01-01",
  teams: [
    { id: "t1", name: "Ice Owls", logo: null },
    { id: "t2", name: "Night Owls", logo: null },
  ],
  games,
});
const none = { lowRings: 0, requests: 0, likely: 0 };
const render = (
  data: OverviewGames,
  team: string | null = null,
  extra = none,
) =>
  renderToStaticMarkup(
    <OverviewDay
      data={data}
      team={team}
      scope={{ guild: undefined }}
      extra={extra}
    />,
  );

describe("clock", () => {
  it("reads 24-hour time as numerals and a period", () => {
    expect(clock("21:30")).toEqual({ digits: "9:30", period: "PM" });
    expect(clock("00:05")).toEqual({ digits: "12:05", period: "AM" });
    expect(clock("12:00")).toEqual({ digits: "12:00", period: "PM" });
  });
});

describe("Overview follows the date", () => {
  it("shows a game today with segment time, facts and the headcount in words", () => {
    const out = render(base([game("g1")]));
    expect(out).toContain('aria-label="9:30 PM"');
    expect(out).toContain("Kirkland · Rink 2");
    expect(out).toContain("Locker room 3");
    expect(out).toContain("Dark jersey");
    for (const word of ["In", "Maybe", "Out", "No reply"])
      expect(out).toContain(`${word} <b>`);
    expect(out).toContain('href="/games/g1"');
  });

  it("lists tonight's games of every team in one panel", () => {
    const data = base([
      game("g1"),
      game("g2", { teamId: "t2", opponent: "Wolves", time: "20:15" }),
    ]);
    const out = render(data);
    expect(out.match(/<section/g)?.length).toBe(1 + 1); // tonight and to do
    expect(out).toContain("Ice Owls vs Northshore");
    expect(out).toContain("Night Owls vs Wolves");
  });

  it("limits tonight to one team when the team is in the address", () => {
    const data = base([
      game("g1"),
      game("g2", { teamId: "t2", opponent: "Wolves" }),
    ]);
    expect(render(data, "t2")).not.toContain("Northshore");
    expect(render(data, "gone")).toContain("Wolves");
  });

  it("shows the next game with a date and the days to go", () => {
    const out = render(base([game("g1", { date: "2030-01-07" })]));
    expect(out).toContain("Ice Owls vs Northshore");
    expect(out).toContain("Monday, January 7 · 9:30 PM · in 6 days");
    expect(out).not.toContain("nr-seg");
  });

  it("says plainly when no game is scheduled", () => {
    const out = render(base([]));
    expect(out).toContain("No game scheduled.");
    expect(out).not.toContain("To do");
  });

  it("leaves out facts the game does not have", () => {
    const out = render(
      base([game("g1", { rink: "", lockerRoom: "", jersey: null })]),
    );
    expect(out).not.toContain("Locker room");
    expect(out).not.toContain("jersey");
  });
});

describe("To do", () => {
  it("has a row for each fixable thing, each with one link", () => {
    const data = base([
      game("g1", { lineup: null, postFailed: true }),
      game("g2", { date: "2030-01-09", postFailed: true }),
    ]);
    const rows = todoRows(dayState(data, null), data, {
      lowRings: 2,
      requests: 1,
      likely: 3,
    });
    expect(rows.map((row) => row.text)).toEqual([
      "4 players with no reply · Ice Owls vs Northshore",
      "No lineup published · Ice Owls vs Northshore",
      "Post failed · Ice Owls vs Northshore",
      "Post failed · Ice Owls vs Northshore",
      "2 rings running low",
      "1 hollow request",
      "3 likely suspensions",
    ]);
    const out = render(data, null, { lowRings: 2, requests: 1, likely: 3 });
    expect(out).toContain("To do");
    expect(out).toContain('href="/hollows"');
  });

  it("has no panel when nothing needs doing", () => {
    const data = base([
      game("g1", { counts: { in: 12, maybe: 0, out: 0, noReply: 0 } }),
    ]);
    expect(render(data)).not.toContain("To do");
  });
});

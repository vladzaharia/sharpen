import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { clock } from "../src/core/game-clock";
import {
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
vi.mock("../web/client", () => ({
  ApiError: class extends Error {},
  get: vi.fn(),
  workspaceKey: () => [],
}));
vi.mock("../web/workspace", () => ({
  linkSearch: () => ({}),
  useTeamOverview: () => ({}),
  useTeamScope: () => ({ ready: true, team: "all" }),
  useWorkspace: () => ({ guild: "g" }),
}));

const game = (id: string, extra: Partial<OverviewGame> = {}): OverviewGame => ({
  id,
  teamId: "t1",
  startsAt:
    Date.parse(
      `${extra.date ?? "2030-01-01"}T${extra.time ?? "21:30"}:00-08:00`,
    ) / 1000,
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
const render = (data: OverviewGames, team = "all", extra = none) =>
  renderToStaticMarkup(
    <OverviewDay
      data={data}
      team={team}
      link={() => ({})}
      extra={extra}
      now={Date.parse("2030-01-01T20:45:00-08:00") / 1000}
    />,
  );

describe("club clock", () => {
  it("keeps the correct period across midnight and noon", () => {
    const at = (local: string) =>
      clock(Date.parse(`2030-01-01T${local}:00-08:00`) / 1000);
    expect(at("21:30")).toEqual("9:30\u00a0PM");
    expect(at("00:05")).toEqual("12:05\u00a0AM");
    expect(at("12:00")).toEqual("12:00\u00a0PM");
  });
});

describe("Overview follows the date", () => {
  it("shows a game today with segment time, facts and the headcount in words", () => {
    const out = render(base([game("g1")]));
    expect(out).toContain('aria-label="9:30 PM"');
    expect(out).toContain("Tonight");
    expect(out).toContain("In 45 min");
    expect(out.match(/data-lit=/g)).toHaveLength(45);
    expect(out).toContain("Kirkland · Rink 2");
    expect(out).toContain("Locker room 3");
    expect(out).toContain("Dark jersey");
    for (const word of ["In", "Maybe", "Out", "No reply"])
      expect(out).toContain(`${word} <b>`);
    expect(out).toContain('href="/games/g1"');
  });

  it("carries both fallback crests, preferred logos and solo practices into Overview", () => {
    const data = base([game("g1", { opponentColor: "#16192D" })]);
    data.teams = [{ id: "t1", name: "Ice Owls", color: "#C3E8DE", logo: null }];
    const html = render(data);
    for (const colour of ["#C3E8DE", "#16192D"])
      expect(html).toContain(`fill="${colour}"`);
    const logo = "/team-logos/123456789012345678.png";
    expect(
      render({ ...data, games: [game("g2", { opponentLogo: logo })] }),
    ).toContain(`src="${logo}"`);
    const practice = render({
      ...data,
      games: [game("g3", { kind: "practice", opponent: "" })],
    });
    expect(practice).toContain("Ice Owls practice");
    expect(practice).not.toContain(" vs ");
  });

  it("leads with the first game and lists the rest of tonight together", () => {
    const data = base([
      game("g1"),
      game("g2", { teamId: "t2", opponent: "Wolves", time: "20:15" }),
    ]);
    const out = render(data);
    expect(out.match(/class="game-hero"/g)).toHaveLength(1);
    expect(out).toContain("Also today");
    expect(out).toContain("4 players with no reply · Ice Owls vs Northshore");
    expect(out).toContain("4 players with no reply · Night Owls vs Wolves");
    expect(out).toContain("Ice Owls vs Northshore");
    expect(out).toContain("Night Owls vs Wolves");
  });

  it("limits tonight to the team in view", () => {
    const data = base([
      game("g1"),
      game("g2", { teamId: "t2", opponent: "Wolves" }),
    ]);
    expect(render(data, "t2")).not.toContain("Northshore");
  });

  it("shows the next game with a date and the days to go", () => {
    const out = render(base([game("g1", { date: "2030-01-07" })]));
    expect(out).toContain("Ice Owls vs Northshore");
    expect(out).toContain("Mon Jan 7");
    expect(out).toContain("In 6 days");
    expect(out).toContain('aria-label="9:30 PM"');
    expect(out).not.toContain("sport-dial");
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
  it("has a row for each game and each other fixable thing, one way into a game each", () => {
    const data = base([
      game("g1", { lineup: null, postFailed: true }),
      game("g2", { date: "2030-01-09", postFailed: true }),
    ]);
    const rows = todoRows(dayState(data, "all"), data, {
      lowRings: 2,
      requests: 1,
      likely: 3,
    });
    expect(rows.map((row) => row.text)).toEqual([
      "4 players with no reply · No lineup published · Post failed",
      "Post failed · Ice Owls vs Northshore",
      "2 rings running low",
      "1 hollow request",
      "3 likely suspensions",
    ]);
    const out = render(data, "all", { lowRings: 2, requests: 1, likely: 3 });
    expect(out).toContain("To do");
    expect(out).toContain('href="/hollows"');
    // Every row has its way in: tonight's game in the hero and its row, a later game in its row.
    expect(rows.every((row) => row.action.to)).toBe(true);
    expect(out.match(/href="\/games\/g1"/g)).toHaveLength(2);
    expect(out.match(/href="\/games\/g2"/g)).toHaveLength(1);
    // Only the Today hero keeps the button; the rows are links.
    expect(out.match(/Open game/g)).toHaveLength(1);
  });

  it("has no panel when nothing needs doing", () => {
    const data = base([
      game("g1", { counts: { in: 12, maybe: 0, out: 0, noReply: 0 } }),
    ]);
    expect(render(data)).not.toContain("To do");
  });
});

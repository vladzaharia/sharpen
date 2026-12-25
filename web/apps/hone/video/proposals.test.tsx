import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  GameJersey,
  VideoOptions,
  VideoReview,
} from "../../../../src/team/coaching/video-api";
import { assignment, FilmError, type Game, initial, prepare } from "./model";
import { preview, runApproved } from "./review";
import { PlayerLinks } from "./uniforms";

const roster = [
  { id: "a", name: "First skater", number: "7" },
  { id: "b", name: "Second player", number: "8" },
  { id: "c", name: "Third player", number: "21" },
];
const zero: GameJersey = { personId: "a", number: "0", role: "skater" };
const goalie: GameJersey = { personId: "b", number: "18", role: "goalie" };
const game: Game = {
  id: "first",
  kind: "game",
  side: "home",
  startsAt: 1000,
  endsAt: 4600,
  rink: "Rink",
  opponent: "Visitors",
  players: [zero, goalie],
};
const colors = {
  home: { primary: "#123456", secondary: "#789abc" },
  away: { primary: "#fedcba", secondary: "#654321" },
};
const options: VideoOptions = {
  teamId: "team",
  month: "2030-01",
  enabled: true,
  livebarn: true,
  upload: false,
  games: [game],
  teams: [],
  jobs: [],
  colors,
  used: { downloads: 0, downloadMinutes: 0, footageMinutes: 0 },
  remaining: { downloads: 4, downloadMinutes: 120, footageMinutes: 120 },
};
const recording = { venue: "Rink", surface: "South", view: "pano" } as const;

function open(g: Game) {
  return initial({ game: g }, { ...options, games: [g] }, roster);
}
function numbers(g: Game) {
  return renderToStaticMarkup(
    <PlayerLinks game={g} draft={open(g)} roster={roster} edit={vi.fn()} />,
  );
}

vi.mock("./kits.css?url", () => ({ default: "/kits.css" }));

describe("Game jersey proposals", () => {
  it.each(["game", "playoff"])(
    "shows only this %s and only current roster members, without confirming",
    (kind) => {
      const fixture = {
        ...game,
        kind,
        players: [zero, goalie, { ...zero, personId: "former", number: "11" }],
      };
      const other = {
        ...fixture,
        id: "other",
        players: [{ ...zero, personId: "c", number: "21" }],
      };
      const issued = { ...options, games: [other, fixture] };
      const draft = initial({ game: fixture }, issued, roster);
      expect(draft.players).toStrictEqual([zero, goalie]);
      expect(draft.players[0]).not.toBe(zero);
      expect(draft.playersConfirmed).toBe(false);
      expect(draft.kitsConfirmed).toBe(false);
      expect(draft.colors.away).toEqual({ primary: "", secondary: "" });
      const filled = { ...draft, kitsConfirmed: true, colors };
      expect(() => assignment(filled, fixture, roster)).toThrow(/Confirm each/);
      const confirmed = { ...filled, playersConfirmed: true };
      expect(() => assignment(confirmed, fixture, roster.slice(1))).toThrow(
        FilmError,
      );
      expect(assignment(confirmed, fixture, roster).numbers).toEqual([
        { personId: "a", number: 0, goalie: false },
        { personId: "b", number: 18, goalie: true },
      ]);
      const html = numbers(fixture);
      expect(html).toContain("Edit player 1: First skater, 0");
      expect(html).toContain("Edit player 2: Second player, 18, Goalie");
      expect(html).toContain("Clear all players");
      expect(html).not.toMatch(/former|Third player|Sweater color|checked=""/);
    },
  );

  it("uses current options, never a stale target, another date or a roster default", () => {
    const changed = { ...game, players: [{ ...zero, number: "42" }] };
    expect(initial({ game: changed }, options, roster).players).toEqual([
      zero,
      goalie,
    ]);
    for (const stale of [
      { ...game, id: "missing" },
      { ...game, startsAt: 1 },
      { ...game, endsAt: 1 },
      { ...game, kind: "scrimmage" },
      { ...game, opponent: "New opponent" },
      { ...game, side: "away" as const },
    ])
      expect(initial({ game: stale }, options, roster).players).toEqual([]);
    for (const changes of [
      { enabled: false },
      { livebarn: false, upload: false },
      { games: [] },
      { games: [{ ...game, players: undefined }] },
    ])
      expect(
        initial({ game }, { ...options, ...changes }, roster).players,
      ).toEqual([]);
    expect(initial({ game }, options).players).toEqual([]);
    expect(initial({}, options, roster).players).toEqual([]);
    expect(open({ ...game, kind: "practice" }).players).toEqual([]);
  });

  it("refuses ambiguous or malformed proposed assignments without guessing a wearer", () => {
    for (const players of [
      [zero, zero],
      [zero, { ...zero, number: "7" }],
      [zero, { ...goalie, number: "00" }],
      [{ ...zero, number: "" }],
      [{ ...zero, number: "100" }],
      [{ ...zero, number: "-1" }],
      [{ ...zero, role: "other" } as unknown as GameJersey],
    ])
      expect(open({ ...game, players }).players).toEqual([]);
  });

  it("requires independent sweater colors for two skaters wearing zero and excludes goalies", () => {
    const extra = { ...zero, color: 14 };
    const second = { ...zero, personId: "c" };
    const session = {
      ...game,
      kind: "scrimmage",
      players: [extra, goalie, second],
    };
    const draft = open(session);
    expect(draft.players).toStrictEqual([zero, second]);
    expect(draft.side).toBeUndefined();
    const html = numbers(session);
    expect(html.match(/Edit player \d: /g)).toHaveLength(2);
    // Neither has a sweater yet, so there is nothing to confirm.
    expect(html).toMatch(/<input[^>]*disabled=""/);
    expect(html).not.toMatch(/Goalie|Second player|checked=""/);
    const confirmed = { ...draft, playersConfirmed: true };
    expect(() => assignment(confirmed, session, roster)).toThrow(
      /sweater color/,
    );
    const assign = (color: number) =>
      assignment(
        {
          ...confirmed,
          players: [
            { ...zero, color: 14 },
            { ...second, color },
          ],
        },
        session,
        roster,
      );
    expect(() => assign(14)).toThrow(/once per sweater color/);
    expect(assign(9)).toEqual({
      expectedSide: "home",
      numbers: [
        { personId: "a", number: 0, goalie: false, color: 14 },
        { personId: "c", number: 0, goalie: false, color: 9 },
      ],
    });
  });

  it("leaves older games empty and supports explicit manual links or team-only review", () => {
    const old = { ...game, players: undefined };
    const manual = { ...open(old), kitsConfirmed: true, colors };
    const html = numbers(old);
    expect(html).toContain("Link player");
    expect(html).not.toMatch(/Edit player|Clear all players|Confirm these/);
    expect(assignment(manual, old, roster).numbers).toEqual([]);
    expect(
      assignment(
        { ...manual, players: [zero], playersConfirmed: true },
        old,
        roster,
      ).numbers,
    ).toEqual([{ personId: "a", number: 0, goalie: false }]);
  });
});

const receipt: VideoReview = {
  teamId: options.teamId,
  payer: "team",
  confirmation: "80000000-0000-4000-8000-000000000001",
  games: [
    {
      id: "job",
      credits: 15,
      level: "own",
      duplicate: false,
      upgrade: false,
      clips: 2,
      downloads: 3,
      downloadMinutes: 90,
      footageMinutes: 60,
    },
  ],
};
function corrected() {
  const draft = {
    ...open(game),
    recording,
    colors,
    kitsConfirmed: true,
    playersConfirmed: true,
    players: [zero, { ...goalie, number: "27", role: "skater" as const }],
  };
  const { request } = prepare(draft, { game }, roster, options, game.endsAt);
  return { title: "Visitors", request: { ...request, id: "job", feeds: [] } };
}

describe("Analysis confirmation", () => {
  it("never previews player identities for scouting", async () => {
    const item = corrected();
    const send = vi.fn(async () => receipt);
    for (const level of ["medium", "deep"] as const) {
      const request = { ...item.request, level, gameId: undefined };
      await expect(
        preview(options, [{ ...item, request }], send),
      ).rejects.toThrow(FilmError);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("requires a new preview after changing a confirmed skater’s sweater", async () => {
    const session = { ...game, kind: "scrimmage", players: [zero] };
    const current = { ...options, games: [session] };
    const draft = {
      ...open(session),
      recording,
      playersConfirmed: true,
      players: [{ ...zero, color: 14 }],
    };
    const { request } = prepare(
      draft,
      { game: session },
      roster,
      current,
      game.endsAt,
    );
    const item = {
      title: "Scrimmage",
      request: { ...request, id: "job", feeds: [] },
    };
    const checked = await preview(current, [item], async () => receipt);
    const [skater] = item.request.assignment.numbers;
    expect.assert(skater);
    expect(skater.number).toBe(0);
    skater.color = 9;
    const send = vi.fn(async () => receipt);
    await expect(runApproved(current, checked, send)).rejects.toThrow(
      FilmError,
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("sends the exact corrected assignments with the original confirmation only after approval", async () => {
    const send = vi.fn(async () => receipt);
    const item = corrected();
    const checked = await preview(options, [item], send);
    const body = {
      team: "team",
      requests: [
        {
          id: "job",
          level: "own",
          gameId: "first",
          feeds: [],
          recording,
          assignment: {
            expectedSide: "home",
            colors,
            numbers: [
              { personId: "a", number: 0, goalie: false },
              { personId: "b", number: 27, goalie: false },
            ],
          },
        },
      ],
    };
    expect(send.mock.calls).toEqual([[{ action: "preview", ...body }]]);
    await runApproved(structuredClone(options), checked, send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({
      action: "run",
      confirmation: receipt.confirmation,
      ...body,
    });
    expect(game.players).toEqual([zero, goalie]);
  });

  it("withholds a run after a changed or withdrawn proposal, role, correction, game or month", async () => {
    const checked = await preview(options, [corrected()], async () => receipt);
    const send = vi.fn(async () => receipt);
    for (const changes of [
      { month: "2030-02" },
      { games: [] },
      { games: [{ ...game, players: undefined }] },
      { games: [{ ...game, players: [{ ...zero, number: "8" }, goalie] }] },
      {
        games: [
          { ...game, players: [zero, { ...goalie, role: "skater" as const }] },
        ],
      },
    ])
      await expect(
        runApproved({ ...options, ...changes }, checked, send),
      ).rejects.toThrow(FilmError);
    const edited = corrected();
    edited.request.assignment.numbers.reverse();
    await expect(
      runApproved(options, { ...checked, items: [edited] }, send),
    ).rejects.toThrow(FilmError);
    expect(send).not.toHaveBeenCalled();
  });
});

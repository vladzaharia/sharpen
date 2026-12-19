import { describe, expect, it, vi } from "vitest";
import type { VideoOptions } from "../../../../src/team/coaching/video-api";
import { feedsFor, maxBytes, validateSources } from "./media";
import {
  assignment,
  available,
  FilmError,
  type Game,
  initial,
  kits,
  prepare,
  type Source,
} from "./model";

const now = Date.UTC(2026, 11, 18) / 1000;
const game: Game = {
  id: "game",
  kind: "game",
  opponent: "Opponent",
  startsAt: now - 7500,
  endsAt: now - 3900,
  rink: "Rink",
  side: "away",
};
const colors = {
  home: { primary: "#123456", secondary: "#234567" },
  away: { primary: "#345678", secondary: "#456789" },
};
const usage = {
  downloads: 0,
  downloadMinutes: 0,
  footageMinutes: 0,
};
const options: VideoOptions = {
  teamId: "team",
  month: "2026-12",
  enabled: true,
  used: usage,
  remaining: { downloads: 6, downloadMinutes: 180, footageMinutes: 240 },
  upload: true,
  livebarn: true,
  colors,
  games: [game],
  jobs: [],
  teams: [],
};
const recording = { venue: "Venue", surface: "Sheet", view: "pano" } as const;
const roster = [
  { id: "one", name: "First" },
  { id: "two", name: "Second" },
];
const draft = {
  ...initial({ game }, options),
  colors,
  kitsConfirmed: true,
  recording,
};
const player = { personId: "one", number: "7", role: "skater" } as const;

describe("Fixture identity", () => {
  it("requires enabled analysis and at least one video source", () => {
    expect(available(options)).toBe(true);
    expect(available({ ...options, enabled: false })).toBe(false);
    expect(available({ ...options, upload: false, livebarn: false })).toBe(
      false,
    );
  });
  it("uses only the scheduled kit and requires current confirmation", () => {
    expect(initial({ game }, options).colors).toEqual({
      away: colors.away,
      home: { primary: "", secondary: "" },
    });
    expect(kits("home", colors).away.primary).toBe("");
    expect(kits(undefined, colors).home.primary).toBe("");
    expect(() => assignment({ ...draft, side: "home" }, game, roster)).toThrow(
      FilmError,
    );
    expect(() =>
      assignment({ ...draft, kitsConfirmed: false }, game, roster),
    ).toThrow(FilmError);
    expect(() =>
      assignment(
        { ...draft, colors: { home: colors.home, away: colors.home } },
        game,
        roster,
      ),
    ).toThrow(FilmError);
    expect(prepare(draft, { game }, roster, options, now).blocks).toBe(3);
  });
  it("keeps players optional and rejects stale, duplicated and unconfirmed links", () => {
    expect(assignment(draft, game, roster).numbers).toEqual([]);
    const linked = { ...draft, players: [player] };
    expect(() => assignment(linked, game, roster)).toThrow(FilmError);
    const confirmed = { ...linked, playersConfirmed: true };
    expect(() => assignment(confirmed, game, [])).toThrow(FilmError);
    expect(() =>
      assignment(
        {
          ...confirmed,
          players: [player, { ...player, number: "07", personId: "two" }],
        },
        game,
        roster,
      ),
    ).toThrow(FilmError);
    expect(assignment(confirmed, game, roster).numbers).toEqual([
      { personId: "one", number: 7, goalie: false },
    ]);
  });
  it("strips uniforms for internal ice and keeps goalies out of scrimmages", () => {
    const scrimmage = { ...game, kind: "scrimmage" };
    const goalie = {
      ...draft,
      players: [{ ...player, role: "goalie" as const }],
      playersConfirmed: true,
    };
    expect(assignment(draft, scrimmage, roster)).toEqual({
      expectedSide: "home",
      numbers: [],
    });
    expect(() => assignment(goalie, scrimmage, roster)).toThrow(FilmError);
    expect(
      assignment(goalie, { ...game, kind: "practice" }, roster).numbers[0]
        ?.goalie,
    ).toBe(true);
  });
  it("uses exact schedule IDs and never sends player links while scouting", () => {
    const recent = {
      key: "fixture",
      home: "h",
      away: "a",
      homeName: "Home",
      awayName: "Away",
      startsAt: game.startsAt,
      minutes: 60,
      rink: "Rink",
      ...recording,
    };
    const selected = initial({ recent }, options);
    expect(selected.recording).toEqual(recording);
    expect(selected.colors.home.primary).toBe("");
    const { request } = prepare(
      { ...selected, colors, kitsConfirmed: true, players: [player] },
      { recent },
      roster,
      options,
      now,
    );
    expect(request.fixture).toEqual({
      key: "fixture",
      home: "h",
      away: "a",
      startsAt: game.startsAt,
      minutes: 60,
    });
    expect(request.assignment.numbers).toEqual([]);
    expect(request).not.toHaveProperty("gameId");
  });
  it("rejects invalid, skipped, repeated, expired or unfinished Pacific games", () => {
    const fields = {
      ...draft,
      level: "deep" as const,
      home: "Home",
      away: "Away",
      minutes: "60",
    };
    const manual = (date: string, time: string, asOf = now) =>
      prepare({ ...fields, date, time }, {}, [], options, asOf);
    expect(manual("2026-12-16", "16:15").request.fixture?.startsAt).toBe(
      Date.UTC(2026, 11, 17, 0, 15) / 1000,
    );
    expect(() =>
      manual("2026-02-30", "12:00", Date.UTC(2026, 2, 10) / 1000),
    ).toThrow(FilmError);
    expect(() =>
      manual("2026-03-08", "02:30", Date.UTC(2026, 2, 10) / 1000),
    ).toThrow(FilmError);
    expect(() => manual("2026-11-01", "01:30")).toThrow(FilmError);
    expect(() => manual("2026-01-01", "05:00")).toThrow(FilmError);
    expect(() => manual("2026-12-17", "15:30")).toThrow(FilmError);
  });
});

function source(name: string, offset = "0"): Source {
  return {
    file: new File([new Uint8Array(2048)], name),
    angle: "rink",
    offset,
  };
}
describe("Video transfers", () => {
  it("checks sizes, types, and the number of LiveBarn blocks before transferring", () => {
    const s = source("rink.mov");
    expect(() => validateSources([s, source("other.mkv")], 0)).toThrow(
      FilmError,
    );
    expect(() => validateSources([s], 12)).toThrow(FilmError);
    Object.defineProperty(s.file, "size", { value: maxBytes });
    expect(() => validateSources([s, source("extra.mp4")], 0)).toThrow(
      FilmError,
    );
  });
  it("validates every angle, total duration and camera offsets before any upload", async () => {
    const upload = vi.fn(async () => "id");
    const attempt = (offset: string, duration: number, blocks: number) =>
      feedsFor(
        [source("first.mov"), source("second.mp4", offset)],
        5400,
        blocks,
        new WeakMap(),
        new AbortController().signal,
        upload,
        vi.fn(),
        async () => duration,
      );
    await expect(attempt("0", 4600, 3)).rejects.toThrow(FilmError);
    await expect(attempt("-1801", 600, 0)).rejects.toThrow(FilmError);
    await expect(attempt("1801", 5400, 0)).rejects.toThrow(FilmError);
    await expect(attempt("0.1", 5400, 0)).rejects.toThrow(FilmError);
    expect(upload).not.toHaveBeenCalled();
  });
  it("retains successful transfers when checking again and respects abort", async () => {
    const s = source("rink.MP4", "-20"),
      cache = new WeakMap();
    const upload = vi.fn(async () => "upload");
    const controller = new AbortController();
    const collect = () =>
      feedsFor(
        [s],
        3600,
        0,
        cache,
        controller.signal,
        upload,
        vi.fn(),
        async () => 120,
      );
    await expect(collect()).resolves.toEqual([
      { id: "upload", offset: -20, angle: "rink", seconds: 120 },
    ]);
    await collect();
    controller.abort();
    await expect(collect()).rejects.toThrow();
    expect(upload).toHaveBeenCalledOnce();
  });
});

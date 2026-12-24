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
  type Player,
  prepare,
  type Source,
  withSources,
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
  it("compares both teams’ colors without regard to order or case", () => {
    const away = { primary: "#bb0000", secondary: "#0000aa" };
    const home = { primary: "#0000AA", secondary: "#BB0000" };
    const same = { ...draft, colors: { home, away } };
    for (const target of [game, undefined])
      expect(() => assignment(same, target, roster)).toThrow(/distinguishing/);
    const saved = { home: away, away };
    const start = initial({ game }, { ...options, colors: saved });
    expect(start.colors).toEqual({
      away,
      home: { primary: "", secondary: "" },
    });
    const opponent = { ...home, secondary: "#ffffff" };
    const confirmed = {
      ...start,
      kitsConfirmed: true,
      colors: { home: opponent, away },
    };
    expect(assignment(confirmed, game, roster).colors).toEqual(
      confirmed.colors,
    );
    for (const kind of ["practice", "scrimmage"] as const)
      expect(assignment(same, { ...game, kind }, roster)).not.toHaveProperty(
        "colors",
      );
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
  it.each(["practice", "scrimmage"])(
    "requires a confirmed sweater color for every %s link, including number zero",
    (kind) => {
      const session = { ...game, kind };
      const confirmed = {
        ...draft,
        playersConfirmed: true,
        players: [
          { ...player, number: "0", color: 1 },
          { ...player, personId: "two", color: 16 },
        ],
      };
      expect(assignment(draft, session, roster)).toEqual({
        expectedSide: "home",
        numbers: [],
      });
      expect(
        prepare(confirmed, { game: session }, roster, options, now).request
          .assignment,
      ).toEqual({
        expectedSide: "home",
        numbers: [
          { personId: "one", number: 0, goalie: false, color: 1 },
          { personId: "two", number: 7, goalie: false, color: 16 },
        ],
      });
      expect(() =>
        assignment({ ...confirmed, playersConfirmed: false }, session, roster),
      ).toThrow(FilmError);
      for (const color of [undefined, 0, -1, 1.5, 17, Number.NaN]) {
        const players = [
          { ...player, number: "0", color: 1 },
          { ...player, personId: "two", color },
        ];
        expect(() =>
          assignment({ ...confirmed, players }, session, roster),
        ).toThrow(FilmError);
      }
    },
  );
  it.each(["practice", "scrimmage"])(
    "allows a repeated %s number only for distinct players in different colors",
    (kind) => {
      const session = { ...game, kind };
      for (const number of ["0", "7"]) {
        const first = { ...player, number, color: 1 };
        const second = {
          ...player,
          personId: "two",
          number: `0${number}`,
          color: 16,
        };
        const link = (other: Player) =>
          assignment(
            { ...draft, playersConfirmed: true, players: [first, other] },
            session,
            roster,
          );
        expect(link(second).numbers).toEqual([
          { personId: "one", number: Number(number), goalie: false, color: 1 },
          { personId: "two", number: Number(number), goalie: false, color: 16 },
        ]);
        expect(() => link({ ...second, color: 1 })).toThrow(FilmError);
        expect(() => link({ ...second, color: undefined })).toThrow(FilmError);
        expect(() => link({ ...second, personId: "one" })).toThrow(FilmError);
      }
    },
  );
  it("keeps goalies out of scrimmages", () => {
    const scrimmage = { ...game, kind: "scrimmage" };
    const goalie = {
      ...draft,
      players: [{ ...player, role: "goalie" as const, color: 14 }],
      playersConfirmed: true,
    };
    expect(() => assignment(goalie, scrimmage, roster)).toThrow(FilmError);
    expect(
      assignment(goalie, { ...game, kind: "practice" }, roster).numbers,
    ).toEqual([{ personId: "one", number: 7, goalie: true, color: 14 }]);
  });
  it.each(["game", "playoff"])(
    "rejects repeated numbers and individual sweater colors in a %s",
    (kind) => {
      const first = { ...player, number: "0" };
      const second = { ...player, personId: "two", number: "00" };
      const link = (players: Player[]) =>
        assignment(
          { ...draft, playersConfirmed: true, players },
          { ...game, kind },
          roster,
        );
      expect(link([first])).toEqual({
        expectedSide: "away",
        colors,
        numbers: [{ personId: "one", number: 0, goalie: false }],
      });
      expect(() => link([first, second])).toThrow(FilmError);
      expect(() => link([{ ...first, color: 1 }])).toThrow(FilmError);
      expect(() =>
        link([
          { ...first, color: 1 },
          { ...second, color: 16 },
        ]),
      ).toThrow(FilmError);
    },
  );
  it("selects the skills profile only for an explicit practice choice", () => {
    for (const kind of ["game", "playoff", "scrimmage", "practice"]) {
      for (const skills of [true, false]) {
        const { request } = prepare(
          { ...draft, skills },
          { game: { ...game, kind } },
          roster,
          options,
          now,
        );
        expect(request.skills).toBe(
          kind === "practice" && skills ? true : undefined,
        );
      }
    }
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
    expect(selected.level).toBe("medium");
    expect(initial({ recent, depth: "deep" }, options).level).toBe("deep");
    expect(initial({ depth: "deep" }, options).level).toBe("deep");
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

describe("LiveBarn by default", () => {
  const rink = new File(["x"], "rink.mp4");
  const file = { file: rink, angle: "rink", offset: "0" } as const;

  it("starts on for games, playoffs and scrimmages, off for practices", () => {
    for (const kind of ["game", "playoff", "scrimmage"])
      expect(
        initial({ game: { ...game, kind } }, options).recording,
      ).toBeDefined();
    expect(
      initial({ game: { ...game, kind: "practice" } }, options).recording,
    ).toBeUndefined();
    expect(initial({}, options).recording).toBeUndefined();
    expect(
      initial({ game }, { ...options, livebarn: false }).recording,
    ).toBeUndefined();
  });

  it("fills the registered venue and sheet only when the rink names one", () => {
    expect(
      initial({ game: { ...game, rink: "SK Renton Small" } }, options)
        .recording,
    ).toEqual({ venue: "Sno-King Renton", surface: "Small Ice", view: "pano" });
    expect(
      initial({ game: { ...game, rink: "Sno-King Renton" } }, options)
        .recording,
    ).toEqual({ venue: "Sno-King Renton", surface: "", view: "pano" });
  });

  it("drops an untouched LiveBarn choice for a rink file and keeps a chosen one", () => {
    const start = initial({ game }, options);
    expect(withSources(start, [file])).toEqual({
      sources: [file],
      recording: undefined,
    });
    expect(withSources({ ...start, recordingChosen: true }, [file])).toEqual({
      sources: [file],
    });
    expect(withSources(start, [{ ...file, angle: "goalie" }])).toEqual({
      sources: [{ ...file, angle: "goalie" }],
    });
    // Editing or removing a file already there chooses nothing.
    expect(
      withSources({ ...start, sources: [file] }, [{ ...file, offset: "4" }]),
    ).toEqual({ sources: [{ ...file, offset: "4" }] });
  });
});

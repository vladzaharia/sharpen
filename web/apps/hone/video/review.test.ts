import { describe, expect, it, vi } from "vitest";
import type {
  VideoCheck,
  VideoOptions,
  VideoReview,
} from "../../../../src/team/coaching/video-api";
import { get } from "../../../client";
import { readOptions } from "./api";
import { FilmError } from "./model";
import { type Item, preview, runApproved, totals } from "./review";

vi.mock("../../../client", () => ({ get: vi.fn() }));

const options = {
  teamId: "team",
  month: "2026-12",
  enabled: true,
  upload: true,
  livebarn: true,
  games: [],
  jobs: [],
  teams: [],
  used: { downloads: 0, downloadMinutes: 0, footageMinutes: 0 },
  remaining: { downloads: 4, downloadMinutes: 120, footageMinutes: 120 },
} satisfies VideoOptions;
const confirmation = "80000000-0000-4000-8000-000000000001";
function scout(id: string): Item {
  return {
    title: id,
    request: {
      id,
      level: "deep",
      feeds: [],
      recording: { venue: "Rink", surface: "North", view: "auto" },
      fixture: {
        key: id,
        home: id,
        away: "visitors",
        startsAt: 12345678,
        minutes: 60,
      },
      assignment: { expectedSide: "home", numbers: [] },
    },
  };
}
const first = scout("one"),
  second = scout("two");
const own: Item = {
  title: "Practice",
  request: {
    id: "team-film",
    level: "own",
    gameId: "game",
    assignment: { expectedSide: "home", numbers: [] },
    feeds: [{ id: "server-id", angle: "rink", offset: 0, seconds: 3600 }],
  },
};
function game({ request }: Item, extra: Partial<VideoCheck> = {}): VideoCheck {
  return {
    id: request.id,
    level: request.level,
    upgrade: false,
    duplicate: false,
    credits: extra.duplicate ? 0 : request.level === "own" ? 15 : 7,
    clips: 5,
    downloads: request.recording ? 2 : 0,
    downloadMinutes: request.recording ? 60 : 0,
    footageMinutes: 60,
    ...extra,
  };
}
const response = (...games: VideoCheck[]): VideoReview => ({
  teamId: options.teamId,
  payer: "team",
  confirmation,
  games,
});

describe("Video review", () => {
  it("rejects options from another team or with invalid activity limits", async () => {
    const load = () =>
      readOptions("guild", "team", new AbortController().signal);
    for (const changes of [
      { teamId: "other" },
      { month: "2026-13" },
      { enabled: 1 },
      { used: null },
      { remaining: { ...options.remaining, downloads: -1 } },
    ]) {
      vi.mocked(get).mockResolvedValueOnce({ ...options, ...changes });
      await expect(load()).rejects.toThrow(FilmError);
    }
    vi.mocked(get).mockResolvedValueOnce(options);
    await expect(load()).resolves.toEqual(options);
  });
  it("previews a full order when recording availability is checked directly with the provider", async () => {
    const direct = { ...options, remaining: null };
    vi.mocked(get).mockResolvedValueOnce(direct);
    await expect(
      readOptions("guild", "team", new AbortController().signal),
    ).resolves.toEqual(direct);
    const batch = [scout("one"), scout("two"), scout("three")];
    const reply = response(...batch.map((item) => game(item)));
    const checked = await preview(direct, batch, async () => reply);
    expect(checked.review).toEqual(reply);
  });
  it("previews a team upload without starting it and passes the exact confirmation on run", async () => {
    const send = vi.fn(async () => response(game(own)));
    const checked = await preview(options, [own], send);
    const body = { team: "team", requests: [own.request] };
    expect(send.mock.calls).toEqual([[{ ...body, action: "preview" }]]);
    expect(await runApproved(options, checked, send)).toEqual([
      { title: own.title, id: own.request.id, duplicate: false },
    ]);
    expect(send.mock.calls[1]).toEqual([
      { ...body, action: "run", confirmation },
    ]);
  });
  it("sends the whole ordered batch once and counts only new activity", async () => {
    const prior = scout("existing");
    const items = [first, prior, second];
    const saved = game(prior, { duplicate: true });
    const checked = await preview(options, items, async () =>
      response(game(first), saved, game(second)),
    );
    const { sum } = totals(checked.review.games);
    expect([
      sum("downloads"),
      sum("downloadMinutes"),
      sum("footageMinutes"),
      sum("clips"),
    ]).toEqual([4, 120, 120, 10]);
    const run = vi.fn(async () =>
      response(game(first), saved, game(second, { duplicate: true })),
    );
    const results = await runApproved(options, checked, run);
    expect(run.mock.calls).toEqual([
      [
        {
          team: "team",
          action: "run",
          requests: items.map((i) => i.request),
          confirmation,
        },
      ],
    ]);
    expect(results.map((r) => r.duplicate)).toEqual([false, true, true]);
  });
  it("does not start a duplicate and permits a cached upgrade without new recordings", async () => {
    const run = vi.fn(async () =>
      response(
        game(first, {
          upgrade: true,
          downloads: 0,
          downloadMinutes: 0,
          footageMinutes: 0,
        }),
      ),
    );
    const empty = { ...options, remaining: options.used };
    const existing = await preview(empty, [first], async () =>
      response(game(first, { duplicate: true })),
    );
    await runApproved(empty, existing, run);
    expect(run).not.toHaveBeenCalled();
    const upgrade = await preview(empty, [first], run);
    await runApproved(empty, upgrade, run);
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("refuses invalid batches before sending", async () => {
    const send = vi.fn(async () => response(game(first)));
    for (const items of [
      [],
      [first, first],
      [first, own],
      Array.from({ length: 11 }, (_, i) => scout(String(i))),
    ])
      await expect(preview(options, items, send)).rejects.toThrow(FilmError);
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects malformed, reordered or foreign previews and invalid totals", async () => {
    const a = game(first),
      b = game(second),
      valid = response(a, b);
    for (const result of [
      { ...valid, teamId: "other" },
      { ...valid, confirmation: "bad" },
      { ...valid, payer: "player" as const },
      response(a, { ...b, credits: -1 }),
      response(a, { ...b, credits: 0 }),
      response(a, { ...b, credits: 1.5 }),
      response(a, { ...b, duplicate: true, credits: 7 }),
      response(a),
      response(b, a),
      response(a, { ...b, id: a.id, duplicate: true }),
      response(a, { ...b, level: "own" }),
      response(a, { ...b, clips: 0 }),
      response(a, { ...b, clips: 1.5 }),
      response(a, { ...b, downloads: -1 }),
      response(a, { ...b, downloadMinutes: NaN }),
      response(a, { ...b, footageMinutes: Infinity }),
      response(a, { ...b, downloads: 3 }),
      response(a, { ...b, downloadMinutes: 61 }),
      response(a, { ...b, footageMinutes: 61 }),
    ])
      await expect(
        preview(options, [first, second], async () => result),
      ).rejects.toThrow(FilmError);
  });
  it("rechecks access, source availability and combined limits before submitting", async () => {
    const checked = await preview(options, [first, second], async () =>
      response(game(first), game(second)),
    );
    const run = vi.fn(async () => checked.review);
    for (const changes of [
      { teamId: "other" },
      { enabled: false },
      { livebarn: false },
      { remaining: { ...options.remaining, downloads: 3 } },
    ])
      await expect(
        runApproved({ ...options, ...changes }, checked, run),
      ).rejects.toThrow(FilmError);
    expect(run).not.toHaveBeenCalled();
  });
  it("never replays after an unknown outcome or reports a mismatched receipt as started", async () => {
    const checked = await preview(options, [first, second], async () =>
      response(game(first), game(second)),
    );
    for (const result of [
      null,
      { ...checked.review, confirmation: crypto.randomUUID() },
      response(game(second), game(first)),
      response(game(first), game(second, { clips: 6 })),
      response(game(first), game(second, { credits: 8 })),
    ]) {
      const run = vi.fn(async () => {
        if (!result) throw new Error("Disconnected");
        return result;
      });
      await expect(runApproved(options, checked, run)).rejects.toThrow();
      expect(run).toHaveBeenCalledOnce();
    }
  });
});

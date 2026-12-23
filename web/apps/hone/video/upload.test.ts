import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, endpoint, post, request } from "../../../client";
import { uploadVideo } from "../upload";
import { feedsFor } from "./media";

vi.mock("../../../client", () => ({
  ApiError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
  endpoint: vi.fn(() => new URL("https://upload.invalid")),
  post: vi.fn(),
  request: vi.fn(),
}));

const serverId = "41000000-0000-4000-8000-000000000001";
const file = new File([new Uint8Array(2048)], "rink.mp4");
const options = {
  guild: "guild",
  team: "team",
  csrf: "csrf",
  level: "own" as const,
  signal: new AbortController().signal,
};
const path = "/api/gameday/hone/upload";
describe("Upload identity", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(post)
      .mockResolvedValue({ ok: true })
      .mockResolvedValueOnce({ id: serverId, chunk: 1200 });
  });
  it("uses a separate server ID for every part, finish and analysis feed", async () => {
    const feeds = await feedsFor(
      [{ file, angle: "rink", offset: "0" }],
      3600,
      0,
      new WeakMap(),
      options.signal,
      (file, progress) => uploadVideo({ ...options, file, progress }),
      vi.fn(),
      async () => 120,
    );
    const start = vi.mocked(post).mock.calls[0]?.[3];
    expect(start).toEqual({
      team: "team",
      action: "start",
      id: expect.any(String),
      level: "own",
      bytes: 2048,
    });
    expect(start).not.toMatchObject({ id: serverId });
    expect(vi.mocked(endpoint).mock.calls).toEqual(
      [1, 2].map((part) => [
        path,
        "guild",
        { team: "team", id: serverId, part },
      ]),
    );
    expect(request).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith(
      path,
      "guild",
      "csrf",
      { team: "team", id: serverId, action: "finish" },
      options.signal,
    );
    expect(feeds).toEqual([
      { id: serverId, angle: "rink", offset: 0, seconds: 120 },
    ]);
  });
  it("aborts once using the issued ID after a failed transfer", async () => {
    vi.mocked(request).mockRejectedValueOnce(new Error("Disconnected"));
    await expect(
      uploadVideo({ ...options, file, progress: vi.fn() }),
    ).rejects.toThrow("Disconnected");
    expect(request).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith(path, "guild", "csrf", {
      team: "team",
      id: serverId,
      action: "abort",
    });
  });
  it("does not make an unconfirmed upload available to analysis", async () => {
    vi.mocked(post).mockResolvedValueOnce({ ok: false });
    const progress = vi.fn();
    await expect(uploadVideo({ ...options, file, progress })).rejects.toThrow(
      "Upload unavailable.",
    );
    expect(progress).not.toHaveBeenCalledWith(100);
  });
});

describe("Goalie clip charge", () => {
  const goalie = "/api/gameday/hone/goalie";
  const clip = (number: string) => ({
    ...options,
    file,
    progress: vi.fn(),
    camera: { staff: true, input: { number } as never },
  });
  // The server as it charges: once for each upload that is finished, however often it is asked.
  const charged = new Set<string>();
  const ids = new Map<string, string>();
  let lost = 0;
  const sent = (action: string) =>
    vi
      .mocked(post)
      .mock.calls.map((call) => call[3] as { action: string; id: string })
      .filter((body) => body.action === action);

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    charged.clear();
    ids.clear();
    vi.mocked(post).mockImplementation(async (_path, _guild, _csrf, body) => {
      const { action, id } = body as { action: string; id: string };
      if (action === "start") {
        if (!ids.has(id)) ids.set(id, `upload-${ids.size + 1}`);
        return { id: ids.get(id), chunk: 2048 };
      }
      if (action === "finish") {
        charged.add(id);
        if (lost-- > 0) throw new TypeError("Disconnected");
      }
      return { ok: true };
    });
  });
  afterEach(() => vi.useRealTimers());

  const settled = async (run: Promise<unknown>) => {
    const end = run.then(
      () => "done",
      () => "lost",
    );
    await vi.runAllTimersAsync();
    return end;
  };

  it("asks again about the same upload when one answer is lost", async () => {
    lost = 1;
    const input = clip("30");
    const sending = vi.fn();
    expect(await settled(uploadVideo({ ...input, sending }))).toBe("done");
    expect(sending).toHaveBeenCalledOnce();
    expect(sent("finish").map((body) => body.id)).toEqual([
      "upload-1",
      "upload-1",
    ]);
    expect(sent("abort")).toEqual([]);
    expect(charged.size).toBe(1);
  });

  it("charges once when the answer is lost and the button is pressed again", async () => {
    lost = 4;
    expect(await settled(uploadVideo(clip("31")))).toBe("lost");
    expect(sent("abort")).toEqual([]);
    expect(await settled(uploadVideo(clip("31")))).toBe("done");
    expect(sent("start")).toHaveLength(1);
    expect(new Set(sent("finish").map((body) => body.id)).size).toBe(1);
    expect(charged.size).toBe(1);
    expect(vi.mocked(post).mock.calls.at(-1)?.[0]).toBe(goalie);
  });

  it("keeps the upload when it is refused while going on after a lost answer", async () => {
    lost = 4;
    expect(await settled(uploadVideo(clip("34")))).toBe("lost");
    vi.mocked(post).mockRejectedValueOnce(new ApiError("Busy", 409));
    expect(await settled(uploadVideo(clip("34")))).toBe("done");
    expect(sent("abort")).toEqual([]);
    expect(sent("start")).toHaveLength(1);
  });

  it("takes a new id for changed settings", async () => {
    lost = 4;
    await settled(uploadVideo(clip("32")));
    expect(await settled(uploadVideo(clip("33")))).toBe("done");
    const [first, second] = sent("start");
    expect(second?.id).not.toBe(first?.id);
  });
});

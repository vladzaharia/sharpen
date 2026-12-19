import { beforeEach, describe, expect, it, vi } from "vitest";
import { endpoint, post, request } from "../../../client";
import { uploadVideo } from "../upload";
import { feedsFor } from "./media";

vi.mock("../../../client", () => ({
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

import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import { outbound } from "./setup";

const origin = publicUrl("/docs", CANONICAL_ORIGIN);
const media = (file = "cues.mp3") =>
  new URL(`/sharpen-ui-media/${file}`, origin);
const data = new Uint8Array([0, 255, 2, 3, 4, 5, 6, 7, 8, 9]);
const modified = "Tue, 01 Jan 2030 11:00:00 GMT";

function mockFile(type = "audio/mpeg", tag = '"a"') {
  return vi.spyOn(env.ASSETS, "fetch").mockImplementation(
    async () =>
      new Response(data, {
        headers: {
          "Content-Type": type,
          "Content-Length": String(data.byteLength),
          ETag: tag,
          "Last-Modified": modified,
        },
      }),
  );
}

describe("Guide media seeking", () => {
  it.each([
    ["cues.mp3", "audio/mpeg"],
    ["breakout.mp4", "video/mp4"],
    ["breakout.webm", "video/webm"],
  ])(
    "supports browser probes for %s when assets only serve whole files",
    async (file, type) => {
      const assets = mockFile(type);
      const response = await SELF.fetch(media(file), {
        headers: { Range: "bytes=0-1" },
      });
      expect(response.status).toBe(206);
      expect(response.headers.get("Accept-Ranges")).toBe("bytes");
      expect(response.headers.get("Content-Range")).toBe("bytes 0-1/10");
      expect(response.headers.get("Content-Length")).toBe("2");
      expect(response.headers.get("Content-Type")).toBe(type);
      expect(response.headers.get("ETag")).toBe('"a"');
      expect(await response.bytes()).toEqual(data.slice(0, 2));
      expect(assets).toHaveBeenCalledOnce();
      expect(outbound).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["bytes=0-", 0, 9],
    ["bytes=6-", 6, 9],
    ["Bytes=2-4", 2, 4],
    ["bytes=9-99999999999999999999", 9, 9],
    ["bytes=-2", 8, 9],
    ["bytes=-999", 0, 9],
  ] as const)(
    "serves %s with inclusive byte offsets",
    async (range, first, last) => {
      mockFile();
      const response = await SELF.fetch(media(), { headers: { Range: range } });
      expect(response.status).toBe(206);
      expect(response.headers.get("Content-Range")).toBe(
        `bytes ${first}-${last}/10`,
      );
      expect(response.headers.get("Content-Length")).toBe(
        String(last - first + 1),
      );
      expect(await response.bytes()).toEqual(data.slice(first, last + 1));
    },
  );

  it.each([
    "bytes=10-",
    "bytes=99999999999999999999-",
    "bytes=-0",
    "bytes=5-3",
  ])("rejects %s with the complete length", async (range) => {
    mockFile();
    const response = await SELF.fetch(media(), { headers: { Range: range } });
    expect(response.status).toBe(416);
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(response.headers.get("Content-Range")).toBe("bytes */10");
    expect((await response.bytes()).length).toBe(0);
  });

  it("returns complete metadata for HEAD and the whole recording without a supported single range", async () => {
    mockFile();
    for (const [method, range] of [
      ["HEAD", "bytes=1-3"],
      ["GET", ""],
      ["GET", "seconds=1-2"],
      ["GET", "bytes=-"],
      ["GET", "bytes=0-1,6-7"],
    ] as const) {
      const response = await SELF.fetch(media(), {
        method,
        headers: range ? { Range: range } : {},
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("Accept-Ranges")).toBe("bytes");
      expect(response.headers.get("Content-Length")).toBe("10");
      expect(response.headers.has("Content-Range")).toBe(false);
      expect(await response.bytes()).toEqual(
        method === "HEAD" ? new Uint8Array() : data,
      );
    }
  });

  it.each([
    ['"a"', '"a"', 206],
    ['"b"', '"a"', 200],
    ['W/"a"', 'W/"a"', 200],
    [modified, '"a"', 206],
    ["Tue, 01 Jan 2030 12:00:00 GMT", '"a"', 200],
  ] as const)(
    "compares If-Range %s exactly and rejects weak validators",
    async (validator, tag, status) => {
      mockFile("audio/mpeg", tag);
      const response = await SELF.fetch(media(), {
        headers: { Range: "bytes=4-", "If-Range": validator },
      });
      expect(response.status).toBe(status);
      expect(response.headers.has("Content-Range")).toBe(status === 206);
      expect(await response.bytes()).toEqual(
        status === 206 ? data.slice(4) : data,
      );
    },
  );

  it("evaluates ordinary preconditions at ASSETS before slicing", async () => {
    const assets = mockFile().mockResolvedValueOnce(
      new Response(null, { status: 304 }),
    );
    const response = await SELF.fetch(media(), {
      headers: { Range: "bytes=0-", "If-None-Match": '"a"', Cookie: "test=1" },
    });
    expect(response.status).toBe(304);
    expect(response.headers.has("Content-Range")).toBe(false);
    const upstream = assets.mock.calls[0]?.[0];
    if (!(upstream instanceof Request)) throw Error("Missing asset request");
    expect(upstream.headers.get("If-None-Match")).toBe('"a"');
    expect(upstream.headers.has("Range")).toBe(false);
    expect(upstream.headers.has("Cookie")).toBe(false);
  });

  it("passes missing files through and cancels oversized streams without a declared length", async () => {
    const cancel = vi.fn();
    mockFile()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockImplementationOnce(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(128 * 1024));
                controller.enqueue(data);
              },
              cancel,
            }),
          ),
      );
    const options = { headers: { Range: "bytes=0-1" } };
    expect((await SELF.fetch(media(), options)).status).toBe(404);
    expect((await SELF.fetch(media(), options)).status).toBe(502);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not intercept adjacent files or writes", async () => {
    const assets = mockFile();
    for (const name of [
      "breakout.vtt",
      "breakout.webp",
      "other.mp3",
      "cues.mp3/",
    ]) {
      expect((await SELF.fetch(media(name))).status).toBe(404);
    }
    expect((await SELF.fetch(media(), { method: "POST" })).ok).toBe(false);
    expect(assets).not.toHaveBeenCalled();
  });
});

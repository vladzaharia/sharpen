import { describe, expect, it } from "vitest";
import { publicFilm } from "../src/public-film";

const film = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const asked: Request[] = [];
const assets = {
  async fetch(request: Request) {
    asked.push(request);
    return request.url.endsWith("/early.mp4")
      ? new Response(film, {
          headers: { "Content-Type": "video/mp4", ETag: '"one"' },
        })
      : new Response("Not found", { status: 404 });
  },
} as unknown as Parameters<typeof publicFilm>[1];
const ask = (headers: Record<string, string> = {}, name = "early") =>
  publicFilm(
    new Request(`https://sharpen.example/hone/${name}.mp4`, { headers }),
    assets,
  );
const bytes = async (response: Response) => [
  ...new Uint8Array(await response.arrayBuffer()),
];

describe("a film on a public page", () => {
  it("answers the first question Safari asks with two bytes", async () => {
    const part = await ask({ Range: "bytes=0-1" });
    expect(part.status).toBe(206);
    expect(part.headers.get("Content-Range")).toBe("bytes 0-1/10");
    expect(part.headers.get("Accept-Ranges")).toBe("bytes");
    expect(part.headers.get("Content-Type")).toBe("video/mp4");
    expect(await bytes(part)).toEqual([0, 1]);
    // The file itself is always read whole.
    expect(asked.at(-1)?.headers.has("Range")).toBe(false);
  });

  it.each([
    ["bytes=4-", "bytes 4-9/10", [4, 5, 6, 7, 8, 9]],
    ["bytes=8-400", "bytes 8-9/10", [8, 9]],
    ["bytes=-3", "bytes 7-9/10", [7, 8, 9]],
  ])("serves %s", async (range, said, expected) => {
    const part = await ask({ Range: range });
    expect(part.status).toBe(206);
    expect(part.headers.get("Content-Range")).toBe(said);
    expect(await bytes(part)).toEqual(expected);
  });

  it("refuses a part the film does not have", async () => {
    const part = await ask({ Range: "bytes=10-" });
    expect(part.status).toBe(416);
    expect(part.headers.get("Content-Range")).toBe("bytes */10");
    expect(await bytes(part)).toEqual([]);
  });

  it("serves the whole film without a range, or for another version", async () => {
    const other = { Range: "bytes=0-1", "If-Range": '"two"' };
    for (const whole of [await ask(), await ask(other)]) {
      expect(whole.status).toBe(200);
      expect(await bytes(whole)).toEqual([...film]);
    }
    expect(
      (await ask({ Range: "bytes=0-1", "If-Range": '"one"' })).status,
    ).toBe(206);
  });

  it("stays out of search and says when a film is not there", async () => {
    expect((await ask()).headers.get("X-Robots-Tag")).toBe("noindex");
    expect((await ask({}, "gone")).status).toBe(404);
  });
});

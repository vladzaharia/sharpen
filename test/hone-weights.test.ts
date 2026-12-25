import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { validVersions } from "../src/team/coaching/run-evidence";
import { handWeights, liveWeights } from "../src/team/coaching/weights";
import manifest from "../video/weights.json";

const weight = (part: string, sha256: string, bytes: number) => ({
  part,
  sha256,
  bytes,
  file: `${part}.onnx`,
});
const bucket = () => env.HONE_WEIGHTS;

function container(status = 204) {
  const put: { path: string; headers: Headers; body: string }[] = [];
  const fetch = async (path: string, init: RequestInit) => {
    put.push({
      path,
      headers: new Headers(init.headers),
      body: await new Response(init.body).text(),
    });
    return new Response(null, { status });
  };
  return { put, fetch };
}

describe("handing model files to the container", () => {
  it("names one version of each part, and goes back by one line", () => {
    for (const { sha256, bytes, file } of liveWeights()) {
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file).toMatch(/^[a-z0-9-]+\.onnx$/);
      expect(bytes).toBeGreaterThan(0);
      expect(bytes).toBeLessThanOrEqual(120_000_000);
    }
    const versions = {
      old: { bytes: 1, file: "a.onnx" },
      new: { bytes: 2, file: "a.onnx" },
    };
    for (const live of ["new", "old"])
      expect(liveWeights({ finder: { live, versions } })).toEqual([
        { part: "finder", sha256: live, ...versions[live as "old"] },
      ]);
    expect(liveWeights({ finder: { live: null, versions } })).toEqual([]);
    expect(Object.keys(manifest)).toEqual([
      "finder",
      "numbers-first",
      "numbers",
      "puck-a",
      "puck-b",
    ]);
  });

  it("lets a review name the file that ran for any part, and no other", () => {
    const image = Object.fromEntries(
      ["prompts", "topics", "rules"].map((k) => [k, "0".repeat(64)]),
    );
    const versions = { ...image, reader: "a", checker: "b" };
    expect(validVersions(versions)).toBe(true);
    for (const part of Object.keys(manifest))
      expect(validVersions({ ...versions, [part]: "1".repeat(64) })).toBe(true);
    expect(validVersions({ ...versions, other: "1".repeat(64) })).toBe(false);
  });

  it("sends one file a call, under its hash", async () => {
    await bucket().put("one", "first");
    await bucket().put("two", "second");
    const list = [weight("finder", "one", 5), weight("numbers", "two", 6)];
    const { put, fetch } = container();
    expect(await handWeights(bucket(), fetch, undefined, list)).toBe(1);
    expect(await handWeights(bucket(), fetch, 1, list)).toBe(2);
    expect(await handWeights(bucket(), fetch, 2, list)).toBeUndefined();
    expect(put.map((p) => [p.path, p.body])).toEqual([
      ["/weights/one", "first"],
      ["/weights/two", "second"],
    ]);
    expect(put[0]?.headers.get("Content-Length")).toBe("5");
    expect(put[0]?.headers.get("X-Hone-Part")).toBe("finder");
    expect(put[0]?.headers.get("X-Hone-File")).toBe("finder.onnx");
  });

  it("passes over a missing or wrong-sized object without stopping", async () => {
    await bucket().put("short", "cu");
    await bucket().put("whole", "whole");
    const list = [
      weight("finder", "absent", 5),
      weight("numbers-first", "short", 5),
      weight("numbers", "whole", 5),
    ];
    const { put, fetch } = container();
    expect(await handWeights(bucket(), fetch, 0, list)).toBe(3);
    expect(put.map((p) => p.path)).toEqual(["/weights/whole"]);
    expect(
      await handWeights(bucket(), fetch, 0, list.slice(0, 2)),
    ).toBeUndefined();
    expect(await handWeights(undefined, fetch, 0, list)).toBeUndefined();
  });

  it("goes on when the container refuses or cannot be reached", async () => {
    await bucket().put("one", "first");
    const list = [weight("finder", "one", 5)];
    expect(await handWeights(bucket(), container(400).fetch, 0, list)).toBe(1);
    const lost = () => Promise.reject(new Error("lost"));
    expect(await handWeights(bucket(), lost, 0, list)).toBe(1);
  });
});

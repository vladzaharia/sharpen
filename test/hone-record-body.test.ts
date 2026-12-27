import { describe, expect, it } from "vitest";
import {
  BODIES,
  type BodyFile,
  LINES,
  STICKS,
  USUAL,
} from "../src/team/coaching/record/body";
import {
  checkParts,
  type Head,
  isSent,
  type Loaded,
  PARTS,
  type PartName,
  partBytes,
  sentHead,
  unpackPart,
  validHead,
  validSentHead,
} from "../src/team/coaching/record/form";
import { openRecord } from "../src/team/coaching/record/judge";
import fixture from "./fixtures/record/body.json";
import madeUp from "./fixtures/record/made-up.json";

// Made by video/tests/record_made_up_body.py. Python is held to the same files.
const head = fixture.head as unknown as Head;
const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
const packed = async (value: unknown) =>
  new Response(
    new Blob([JSON.stringify(value)])
      .stream()
      .pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();

async function others(): Promise<Loaded> {
  const read = async (name: "places" | "paths") => ({
    0: await unpackPart(name, bytes(madeUp.files[name]["0"]), head),
  });
  return { places: await read("places"), paths: await read("paths") };
}
const good = async () =>
  (await unpackPart("body", bytes(fixture.good), head)) as BodyFile;
const beside = async (file: unknown, more: Loaded = {}) =>
  checkParts({ ...(await others()), ...more, body: { 0: file } }, head);

describe("bodies in a record", () => {
  it("accepts the good file", async () => {
    expect(validHead(head)).toBe(true);
    const file = await good();
    await expect(beside(file)).resolves.toBeDefined();
    expect(file.rows.map((row) => row.id)).toEqual([1, 2, 5, 7]);
  });

  it("lets a mark stand still with nothing claimed", async () => {
    const value = await good();
    const row = value.rows[0] as BodyFile["rows"][number];
    // The right skate and the head, at the second moment.
    for (const [mark, lists] of [
      [14, row.skates.slice(0, 2)],
      [16, row.head],
    ] as const) {
      const how = row.how[mark] as string;
      const sure = row.sure[mark] as string;
      expect(how[1]).not.toBe("-");
      for (const one of lists) {
        one[2] = (one[2] as number) + (one[1] as number);
        one[1] = 0;
      }
      row.sure[mark] = `${sure[0]}0${sure.slice(2)}`;
    }
    const file = await unpackPart("body", await packed(value), head);
    await expect(beside(file)).resolves.toBeDefined();
  });

  it("has the broken files", () => {
    expect(new Set(fixture.bad.map((one) => one.name)).size).toBe(42);
  });

  it.each(fixture.bad)("refuses $name", async (one) => {
    const read = unpackPart("body", bytes(one.gz), head);
    if ("fit" in one) {
      const file = await read;
      await expect(beside(file)).rejects.toThrow("do not fit");
    } else await expect(read).rejects.toThrow("Not a game record");
  });

  it("looks at the size before the content", async () => {
    expect(partBytes("body")).toEqual({
      packed: 320 * 1024,
      unpacked: 1536 * 1024,
    });
    await expect(
      unpackPart("body", new ArrayBuffer(320 * 1024 + 1), head),
    ).rejects.toThrow();
  });

  it("has no body for a path of kind other", async () => {
    const paths = (await others()).paths?.[0] as unknown[][];
    const rows = paths.map((r) =>
      r[0] === 2 ? [r[0], "other", ...r.slice(2)] : r,
    );
    const file = await good();
    await expect(
      (async () => beside(file, { paths: { 0: rows } }))(),
    ).rejects.toThrow();
  });

  it.each(["places", "paths"] as const)(
    "needs %s named in the head and loaded",
    async (name) => {
      const { [name]: _, ...from } = head.parts.body?.from ?? {};
      const bare = {
        ...head,
        parts: { ...head.parts, body: { ...head.parts.body, from } },
      };
      expect(validHead(bare)).toBe(false);
      const { [name]: __, ...some } = await others();
      const file = await good();
      expect(() => checkParts({ ...some, body: { 0: file } }, head)).toThrow();
    },
  );

  it("opens them for a drawing only", async () => {
    const file = await good();
    const all = await others();
    expect(() => openRecord(head, { ...all, body: { 0: file } })).toThrow(
      "Only a drawing opens this part",
    );
    expect(() => openRecord(head, { places: all.places })).not.toThrow();
    expect(
      (Object.keys(PARTS) as PartName[]).filter((name) => PARTS[name].drawing),
    ).toEqual(["body"]);
  });

  it("does not tell the page of them", () => {
    const sent = sentHead(head);
    expect(isSent("body")).toBe(false);
    expect(Object.keys(sent.parts)).not.toContain("body");
    expect(validSentHead(sent)).toBe(true);
    expect(
      validSentHead({
        ...sent,
        parts: { ...sent.parts, body: { files: head.parts.body?.files } },
      }),
    ).toBe(false);
  });

  it("takes another version in one line", async () => {
    const later = { ...(await good()), v: 2 };
    const data = await packed(later);
    await expect(unpackPart("body", data, head)).rejects.toThrow();
    BODIES[2] = BODIES[1] as (typeof BODIES)[number];
    try {
      await expect(unpackPart("body", data, head)).resolves.toEqual(later);
    } finally {
      delete BODIES[2];
    }
  });

  it("has the usual size Python has", () => {
    expect(USUAL.map(([a, b]) => [a, b])).toEqual(
      fixture.usual.map(([a, b]) => [a, b]),
    );
    USUAL.forEach(([, , length], i) => {
      expect(length).toBeCloseTo(fixture.usual[i]?.[2] as number, 12);
    });
    for (const [kind, length] of Object.entries(fixture.sticks))
      expect(STICKS[kind as keyof typeof STICKS]).toBe(length);
    const measured = new Set(USUAL.map(([a, b]) => [a, b].sort().join()));
    const free = LINES.map((line) => [...line].sort().join()).filter(
      (line) => !measured.has(line),
    );
    // The trunk bends.
    expect(free.sort()).toEqual(["10,2", "11,3"]);
  });
});

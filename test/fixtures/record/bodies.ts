// A game's stored record and made-up bodies for it, shared by the tests of the job that makes them.
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import type { Env } from "../../../src/env";
import {
  type Head,
  headKey,
  type Made,
  recordKey,
} from "../../../src/team/coaching/record/form";
import fixture from "./body.json";
import madeUp from "./made-up.json";

const all = fixture.head as unknown as Head;
export const madeBody = all.parts.body as Made;
const { body: _, ...parts } = all.parts;
/** The record before its bodies: 70 seconds, two minutes. */
export const made = { ...all, parts } as Head;

export const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
export const gz = async (value: unknown) =>
  new Uint8Array(
    await new Response(
      new Blob([JSON.stringify(value)])
        .stream()
        .pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
/** A file of the other parts. */
export const aside = (part: string, n: string) => {
  const files = madeUp.files as Record<string, Record<string, string>>;
  return bytes(files[part]?.[n] as string);
};
/** Bodies of paths 1, 2, 5 and 7, and a second minute without anybody. */
export const minutes = async (): Promise<Record<string, Uint8Array>> => ({
  "0": bytes(fixture.good),
  "1": await gz({ v: 1, rows: [] }),
});
export const container = (from: Record<string, Uint8Array>) =>
  vi.fn(async (path: string, _init?: RequestInit) => {
    const file = from[path.split("/")[3] as string];
    return new Response(file ?? null, { status: file ? 200 : 404 });
  });

let games = 0;
export const folder = () => `replays/${"b".repeat(64)}/game-${++games}/`;
export async function keep(prefix = folder()) {
  const bucket = (env as Env).HONE_FILM;
  for (const [part, one] of Object.entries(made.parts))
    for (let n = 0; n < one.files; n++)
      await bucket.put(
        recordKey(prefix, part as "places", one.make, n, one.files),
        aside(part, String(n)),
      );
  await bucket.put(headKey(prefix), JSON.stringify(made));
  return prefix;
}
export const keys = async (prefix: string) =>
  (await (env as Env).HONE_FILM.list({ prefix: `${prefix}record/` })).objects
    .map((o) => o.key)
    .sort();

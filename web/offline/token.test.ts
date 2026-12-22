import { beforeEach, expect, it, vi } from "vitest";
import { post } from "../client";
import { restoredUnder } from "./marker";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
});
const MINE = "A".repeat(22);
const OTHER = "B".repeat(22);
const session = (marker?: string) =>
  vi.stubGlobal("document", {
    cookie: marker ? `sharpen_marker=${marker}` : "",
  });
const sent: [path: string, token: string | null, asks: boolean][] = [];

beforeEach(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
  sent.length = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const headers = new Headers(init?.headers);
    sent.push([
      new URL(String(input)).pathname,
      headers.get("X-CSRF-Token"),
      headers.has("X-Sharpen-Marker"),
    ]);
    return Response.json({ csrf: "fresh", ok: true });
  });
});
const write = (csrf: string) => post("/api/player/action", "1", csrf, {});

it("a write from a saved page asks for a token first, in the same session only", async () => {
  session(MINE);
  // A page that showed nothing saved sends what it has.
  await write("");
  expect(sent).toEqual([["/api/player/action", "", false]]);
  restoredUnder(MINE);
  sent.length = 0;
  await write("");
  await write("own");
  expect(sent).toEqual([
    ["/api/session", null, false],
    ["/api/player/action", "fresh", false],
    ["/api/player/action", "own", false],
  ]);
  // Somebody else signed in meanwhile: their token never signs this page's write.
  session(OTHER);
  sent.length = 0;
  await write("");
  expect(sent).toEqual([["/api/player/action", "", false]]);
});

it("a page without a marker asks for one with every request", async () => {
  session();
  await write("own");
  expect(sent).toEqual([["/api/player/action", "own", true]]);
});

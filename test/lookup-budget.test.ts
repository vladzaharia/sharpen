import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  chargeLookups,
  LOOKUP_UNITS_PER_MINUTE,
  REFUSED_LOOKUPS_PER_MINUTE,
  WRITE_LOOKUP_UNITS,
} from "../src/auth";
import type { Env } from "../src/env";
import { guildId, nextId } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { outbound } from "./setup";

const origin = "https://sharpen.example";
let person = "";
/** The person belongs to these servers; every other id refuses them. */
let memberships: string[] = [];
let installed: string[] = [];
const calls = () => outbound.mock.calls.length;
const memberCalls = () =>
  outbound.mock.calls.filter(([url]) => String(url).includes("/members/"))
    .length;

beforeEach(() => {
  vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
  person = nextId();
  memberships = [guildId];
  installed = [guildId];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/users/@me/guilds"))
      return Response.json(installed.map((id) => ({ id, name: "Club" })));
    const member = url.match(/\/guilds\/(\d+)\/members\/(\d+)$/);
    if (member)
      return memberships.includes(member[1] as string)
        ? Response.json({ roles: [], user: { username: "Skater" } })
        : new Response(null, { status: 404 });
    if (url.endsWith("/roles"))
      return Response.json([{ id: guildId, permissions: "1024" }]);
    if (url.endsWith("/channels")) return Response.json([]);
    if (/\/guilds\/\d+$/.test(url))
      return Response.json({ owner_id: "100000000000000099", name: "Club" });
    throw new Error("Unexpected network request");
  });
});

const signIn = () => signedIn({ id: person, name: "Skater" });
/** Any page read for one server; a member without a role is answered after the lookup. */
const read = (session: TestSession, guild = guildId) =>
  SELF.fetch(`${origin}/api/dashboard`, {
    headers: { Cookie: session.cookie, "X-Sharpen-Guild": guild },
  });
const write = (session: TestSession, headers: Record<string, string> = {}) =>
  SELF.fetch(`${origin}/api/action`, {
    method: "POST",
    headers: {
      Cookie: session.cookie,
      "X-Sharpen-Guild": guildId,
      "Content-Type": "application/json",
      Origin: origin,
      "X-CSRF-Token": session.csrf,
      ...headers,
    },
    body: "{}",
  });
async function times(count: number, run: () => Promise<Response>) {
  const statuses = new Set<number>();
  for (let done = 0; done < count; done += 10) {
    const batch = Array.from({ length: Math.min(10, count - done) }, run);
    for (const response of await Promise.all(batch)) {
      statuses.add(response.status);
      await response.arrayBuffer();
    }
  }
  return [...statuses];
}

describe("Discord lookups per person", () => {
  it("leaves room for a busy game night", () => {
    // Per minute, one person: three tabs polling four reads every 10s (72),
    // setup progress every 1.5s (40), a phone and widgets (20), 20 writes.
    const busy = 72 + 40 + 20 + 20 * WRITE_LOOKUP_UNITS;
    expect(busy * 1.5).toBeLessThanOrEqual(LOOKUP_UNITS_PER_MINUTE);
  });

  // The budget's own entry point, so a test need not make hundreds of requests.
  const spend = (units: number) => chargeLookups(env as Env, person, units);

  it("stops reads at the budget, across sessions, and for that person only", async () => {
    const first = await signIn();
    await spend(LOOKUP_UNITS_PER_MINUTE - 1);
    expect((await read(first)).status).toBe(403);
    const before = calls();
    const limited = await read(await signIn());
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expect(calls()).toBe(before);
    person = nextId();
    expect((await read(await signIn())).status).toBe(403);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await read(first)).status).toBe(403);
  });

  it("charges a write more than a read", async () => {
    const session = await signIn();
    await spend(LOOKUP_UNITS_PER_MINUTE - WRITE_LOOKUP_UNITS);
    expect((await write(session)).status).not.toBe(429);
    expect((await read(session)).status).toBe(429);
  });

  it("stops asking about servers that refuse the person, keeping their own", async () => {
    const session = await signIn();
    expect((await read(session)).status).toBe(403);
    const before = memberCalls();
    const statuses = await times(REFUSED_LOOKUPS_PER_MINUTE * 2, () =>
      read(session, nextId()),
    );
    expect(statuses.sort()).toEqual([403, 429]);
    expect(memberCalls() - before).toBe(REFUSED_LOOKUPS_PER_MINUTE);
    // A server they were just in is still asked.
    const own = memberCalls();
    await (await read(session)).arrayBuffer();
    expect(memberCalls()).toBe(own + 1);
  });

  it.each([
    ["another origin", { Origin: "https://elsewhere.example" }],
    ["no token", { "X-CSRF-Token": "" }],
    ["a stale token", { "X-CSRF-Token": "0".repeat(64) }],
  ])("refuses a write with %s before any lookup", async (_, headers) => {
    const session = await signIn();
    const before = calls();
    expect((await write(session, headers)).status).toBe(403);
    expect(calls()).toBe(before);
  });
});

describe("listing a person's servers", () => {
  const list = (session: TestSession, refresh = false) =>
    SELF.fetch(`${origin}/api/servers${refresh ? "?refresh=1" : ""}`, {
      headers: { Cookie: session.cookie },
    });

  it("does not ask again at once about servers that refused", async () => {
    installed = [guildId, nextId(), nextId(), nextId()];
    const session = await signIn();
    await (await list(session)).arrayBuffer();
    expect(memberCalls()).toBe(4);
    await (await list(session, true)).arrayBuffer();
    expect(memberCalls()).toBe(5);
    vi.setSystemTime(Date.now() + 61_000);
    await (await list(session, true)).arrayBuffer();
    expect(memberCalls()).toBe(9);
  });

  it("limits refreshes per person, not per session", async () => {
    for (let n = 0; n < 10; n++)
      expect((await list(await signIn())).status).toBe(200);
    expect((await list(await signIn())).status).toBe(429);
  });

  it("asks about each of the person's servers once for the app list", async () => {
    const session = await signIn();
    const response = await SELF.fetch(`${origin}/api/apps`, {
      headers: { Cookie: session.cookie },
    });
    expect(response.status).toBe(200);
    expect(memberCalls()).toBe(1);
  });
});

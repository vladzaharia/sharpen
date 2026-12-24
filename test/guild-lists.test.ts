import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCESS_ERRORS } from "../src/copy";
import { channelId, guildId, nextId } from "./helpers";
import { signedIn, type TestSession } from "./session";
import { expectLogs, outbound } from "./setup";

const origin = "https://sharpen.example";
const managers = "100000000000000701";
let session: TestSession;
/** What the stand-in answers the next reads of the channels and of the roles; empty means the lists. */
let refusals: (() => Response)[] = [];
/** Reads of the channels Discord still takes before it asks for a wait; null means no limit. */
let left: number | null = null;
let wait = 8;
let channels = [{ id: channelId, name: "team", type: 0 }];

const slowDown = (seconds: number) =>
  Response.json({ retry_after: seconds, global: false }, { status: 429 });
const reads = (list: "channels" | "roles") =>
  outbound.mock.calls.filter(([url]) =>
    String(url).endsWith(`/guilds/${guildId}/${list}`),
  ).length;

beforeEach(async () => {
  vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
  refusals = [];
  left = null;
  wait = 8;
  channels = [{ id: channelId, name: "team", type: 0 }];
  const person = nextId();
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${person}`))
      return Response.json({ roles: [managers], user: { username: "Skater" } });
    if (url.endsWith("/channels")) {
      const refused = refusals.shift();
      if (refused) return refused();
      if (left !== null && left-- <= 0) return slowDown(wait);
      return Response.json(channels);
    }
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
        { id: managers, name: "Managers", permissions: "32" },
      ]);
    if (url.endsWith(`/guilds/${guildId}/emojis`)) return Response.json([]);
    if (url.endsWith("/emojis")) return Response.json({ items: [] });
    if (/\/guilds\/\d+$/.test(url))
      return Response.json({ owner_id: "100000000000000099", name: "Club" });
    throw new Error("Unexpected network request");
  });
  session = await signedIn({ id: person, name: "Skater" });
});

const page = (path: string) =>
  SELF.fetch(`${origin}${path}`, {
    headers: { Cookie: session.cookie, "X-Sharpen-Guild": guildId },
  });
/** What one Front Office page asks for as it opens. */
const open = () =>
  Promise.all(
    [
      "/api/settings",
      "/api/settings",
      "/api/setup?lists=1",
      "/api/settings",
    ].map(page),
  );
const statuses = async (answers: Response[]) =>
  Promise.all(
    answers.map(async (answer) => {
      await answer.arrayBuffer();
      return answer.status;
    }),
  );
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

const named = async (answer: Response) =>
  (await answer.json<{ channels: { name: string }[] }>()).channels.map(
    (channel) => channel.name,
  );

describe("a server's channels and roles", () => {
  it("answers page after page while Discord asks for fewer reads", async () => {
    left = 5;
    const seen: number[] = [];
    for (let opened = 0; opened < 6; opened++) {
      seen.push(...(await statuses(await open())));
      pass(4_000);
    }
    expect(new Set(seen)).toEqual(new Set([200]));
    expectLogs("guild_list_refused");
  });

  it("asks Discord once for a page that wants them four times", async () => {
    await statuses(await open());
    expect(reads("channels")).toBe(1);
    // The other read is the member check's own.
    expect(reads("roles")).toBe(2);
    pass(4_000);
    channels = [{ id: channelId, name: "renamed", type: 0 }];
    expect(await named(await page("/api/settings"))).toEqual(["renamed"]);
    expect(reads("channels")).toBe(2);
  });

  it("waits out one short limit", async () => {
    refusals = [() => slowDown(0.01)];
    expect(await named(await page("/api/settings"))).toEqual(["team"]);
    expect(reads("channels")).toBe(2);
  });

  it("shows what it read within the last minute while Discord is busy or down", async () => {
    await statuses(await open());
    for (const refused of [
      () => slowDown(8),
      () => new Response(null, { status: 502 }),
    ]) {
      pass(20_000);
      refusals = [refused];
      expect(await named(await page("/api/settings"))).toEqual(["team"]);
      expect(refusals).toEqual([]);
    }
    // Forty seconds on, that answer is a minute old.
    pass(20_000);
    for (const path of ["/api/settings", "/api/setup?lists=1"]) {
      refusals = [() => slowDown(8)];
      const answer = await page(path);
      expect([path, answer.status]).toEqual([path, 503]);
      expect(await answer.json()).toEqual({ error: ACCESS_ERRORS.lists });
      pass(9_000);
    }
    // The Teams page does without the channels, and its link dialog says so.
    refusals = [() => slowDown(8)];
    const teams = await page("/api/teams");
    expect(teams.status).toBe(200);
    expect(await teams.json()).toMatchObject({ channels: null });
    pass(9_000);
    expect(await named(await page("/api/settings"))).toEqual(["team"]);
    expectLogs("guild_list_refused");
  });

  it("opens the Teams page without the emojis Discord will not list", async () => {
    const lists = outbound.getMockImplementation();
    if (!lists) throw new Error("Missing the stand-in");
    outbound.mockImplementation(async (input, init) =>
      String(input).endsWith("/emojis") ? slowDown(8) : lists(input, init),
    );
    const teams = await page("/api/teams");
    expect(teams.status).toBe(200);
    expect(await teams.json()).toMatchObject({ emojis: [] });
    expectLogs("emoji_list_refused");
  });

  it("does not pass an earlier answer off as a new one to somebody who asks again", async () => {
    const again = () => page("/api/setup?lists=fresh");
    expect(await named(await again())).toEqual(["team"]);
    pass(4_000);
    refusals = [() => slowDown(8)];
    expect((await again()).status).toBe(503);
    // Discord's wait holds for them too, and the page itself still opens.
    expect((await again()).status).toBe(503);
    expect(await named(await page("/api/setup?lists=1"))).toEqual(["team"]);
    expect(reads("channels")).toBe(2);
    pass(9_000);
    channels = [{ id: channelId, name: "renamed", type: 0 }];
    expect(await named(await again())).toEqual(["renamed"]);
    expectLogs("guild_list_refused");
  });

  it("does not ask again before the wait Discord named is over", async () => {
    refusals = [() => slowDown(30)];
    for (let asked = 0; asked < 5; asked++) {
      expect((await page("/api/settings")).status).toBe(503);
      pass(4_000);
    }
    expect(reads("channels")).toBe(1);
    pass(11_000);
    expect(await named(await page("/api/settings"))).toEqual(["team"]);
    expectLogs("guild_list_refused");
  });

  it("shows nothing it read before once Discord will not let the bot look", async () => {
    await statuses(await open());
    for (const status of [403, 404, 401]) {
      pass(4_000);
      refusals = [
        () => new Response(null, { status }),
        () => new Response(null, { status: 502 }),
      ];
      expect((await page("/api/settings")).status).toBe(503);
      expect((await page("/api/settings")).status).toBe(503);
      expect((await page("/api/settings")).status).toBe(200);
    }
    expectLogs("guild_list_refused");
  });
});

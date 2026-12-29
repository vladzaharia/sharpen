import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HONE_PRIVACY } from "../src/team/coaching/privacy";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let reset = () => {};
beforeAll(() => {
  reset = useTeamModule(teamModule);
});
afterAll(() => reset());

const member = "100000000000000011",
  captain = "100000000000000014";
const origin = "https://sharpen.example";
const player = "/api/player/hone/privacy",
  rally = "/api/gameday/hone/privacy";
const db = <T>(read: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => read(state.storage.sql));

async function setup(hone?: { plus: boolean }) {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      captainRoleId: captain,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES('t','Blues')");
    sql.exec(
      "INSERT INTO team_roles (team_id,role_id,confirmed_by,confirmed_at) VALUES ('t',?,'fixture',0)",
      member,
    );
    sql.exec("INSERT INTO people(id,name,number) VALUES('p','Skater','55')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'p',?)",
      userId,
      JSON.stringify([member]),
    );
    if (hone)
      sql.exec(
        "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES('t',1,?,1)",
        Number(hone.plus),
      );
  });
  let roles = [member];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "Everyone", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    // The server nobody is on.
    if (url.includes("100000000000000777"))
      return Response.json({ message: "Unknown Guild" }, { status: 404 });
    throw new Error("Unexpected provider request");
  });
  const session = await signedIn({ id: userId });
  const call = (
    path: string,
    body?: object,
    { token = session.csrf, guild = guildId, cookie = session.cookie } = {},
  ) =>
    SELF.fetch(`${origin}${path}?guild=${guild}`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: cookie,
        Origin: origin,
        "Content-Type": "application/json",
        "X-CSRF-Token": token,
      },
      body: body && JSON.stringify(body),
    });
  const as = (...next: string[]) => {
    roles = next;
    vi.setSystemTime(Date.now() + 61000);
  };
  const read = async (path = player) => {
    const reply = await call(path);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("Cache-Control")).toContain("no-store");
    return reply.json<{ version: number; seen: number | null }>();
  };
  const rows = () =>
    db((sql) => sql.exec("SELECT * FROM hone_privacy_seen").toArray());
  return { call, as, read, rows };
}

const refused = async (reply: Response) => {
  expect(reply.status).toBe(403);
  expect(await reply.json()).toEqual({ error: "Team unavailable." });
};

describe("the Hone+ privacy addendum", () => {
  it("gives a person of a Hone+ team the text, unseen and then seen", async () => {
    const { read, call, rows } = await setup({ plus: true });
    expect(await read()).toEqual({ ...HONE_PRIVACY, seen: null });
    const marked = await call(player, { version: 1 });
    expect(marked.status).toBe(200);
    expect(await marked.json()).toEqual({ ...HONE_PRIVACY, seen: 1 });
    expect((await read()).seen).toBe(1);
    expect(await rows()).toEqual([{ person_id: "p", version: 1 }]);
  });

  it("says in the approved words what is kept of how everyone moved", () => {
    const kept = HONE_PRIVACY.parts.find((p) => p.title === "What we keep");
    expect(kept?.lines).toContain(
      "With each replay we keep how everyone on the ice, both teams, stood and moved, so the game can be shown in 3D. Everyone is kept at the same size. Everyone who can open the replay sees it. We never use it to recognize or compare anyone. If you ask to be left out, it is taken out too, and all of it goes when the replay goes.",
    );
  });

  it("answers Rally the same, to a Captain only", async () => {
    const { read, call, as } = await setup({ plus: true });
    await refused(await call(rally));
    await refused(await call(rally, { version: 1 }));
    as(member, captain);
    expect(await read(rally)).toEqual(await read(player));
  });

  it.each([
    ["no Hone row", undefined],
    ["Hone only", { plus: false }],
  ])("refuses a team with %s as any other read", async (_, hone) => {
    const { call, rows } = await setup(hone);
    await refused(await call(player));
    await refused(await call(player, { version: 1 }));
    expect(await rows()).toEqual([]);
  });

  const recording = () =>
    db((sql) =>
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t','2026-01-02',?)",
        JSON.stringify({
          date: "2026-01-02",
          startsAt: 1,
          endsAt: 2,
          skaters: [],
          video: {
            follow: { id: "follow", start: 0 },
            rink: { id: "rink", start: 0 },
          },
        }),
      ),
    );
  const review = (coverage: object | null, state = "complete") =>
    db((sql) =>
      sql.exec(
        `INSERT INTO hone_jobs(id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,
          home_ref,away_ref,home_name,away_name,request,quote,coverage)
         VALUES('j','t','f','own','game','o',?,0,0,0,'h','a','Blues','Reds','{}','{}',?)`,
        state,
        coverage && JSON.stringify(coverage),
      ),
    );

  it.each([
    ["a scrimmage recording", recording],
    ["a game replay", () => review({ replay: { parts: 1, mapped: true } })],
  ])("lets a team without Hone+ read while it keeps %s", async (_, film) => {
    const { read, call } = await setup({ plus: false });
    await refused(await call(player));
    await film();
    expect((await read()).seen).toBeNull();
    await db((sql) => sql.exec("UPDATE teams SET archived_at=1"));
    expect((await call(player, { version: 1 })).status).toBe(200);
  });

  it("does not count a review with no film, a withdrawn one or an archived team", async () => {
    const { call, rows } = await setup({ plus: false });
    await review(null);
    await refused(await call(player));
    await db((sql) =>
      sql.exec(
        `UPDATE hone_jobs SET state='withdrawn', coverage='{"replay":{"parts":1,"mapped":true}}'`,
      ),
    );
    await refused(await call(player));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=1");
      sql.exec("UPDATE teams SET archived_at=1");
    });
    await refused(await call(player));
    expect(await rows()).toEqual([]);
  });

  it("refuses someone on no team, another server and a signed-out caller", async () => {
    const { call, as, rows } = await setup({ plus: true });
    for (const reply of [
      await call(player, undefined, { cookie: "" }),
      await call(player, { version: 1 }, { cookie: "" }),
      await call(player, undefined, { guild: "100000000000000777" }),
      await call(player, { version: 1 }, { guild: "100000000000000777" }),
      await call(player, { version: 1 }, { token: "wrong" }),
    ]) {
      expect(reply.ok).toBe(false);
      expect(await reply.text()).not.toContain("Game film");
    }
    as();
    await refused(await call(player));
    expect(await rows()).toEqual([]);
  });

  it("takes no version that does not exist", async () => {
    const { call, rows } = await setup({ plus: true });
    for (const version of [
      0,
      HONE_PRIVACY.version + 1,
      1.5,
      "1",
      null,
      undefined,
    ]) {
      const reply = await call(player, { version });
      expect(reply.status).toBe(400);
    }
    expect(await rows()).toEqual([]);
  });

  it("keeps one row when two tabs mark it at once, and never goes back", async () => {
    const { call, rows } = await setup({ plus: true });
    const both = await Promise.all([
      call(player, { version: 1 }),
      call(player, { version: 1 }),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await rows()).toEqual([{ person_id: "p", version: 1 }]);
    await db((sql) => sql.exec("UPDATE hone_privacy_seen SET version=2"));
    await call(player, { version: 1 });
    expect(await rows()).toEqual([{ person_id: "p", version: 2 }]);
  });

  it("names no person and no company but OpenAI, Cloudflare and Discord, and says no more than the text agreed", () => {
    const whole = HONE_PRIVACY.parts
      .flatMap((part) => [part.title, ...part.lines])
      .join(" ");
    // Cloudflare sorts the comments. This is all that is said of it, and the only
    // place that speaks of models.
    const sorting =
      "Cloudflare hosts Sharpen. Its models also sort the comments you leave on answers, to tell us what to improve.";
    expect(whole.split(sorting)).toHaveLength(2);
    const text = whole.replace(sorting, "");
    expect(text).not.toMatch(
      /LiveBarn|Anthropic|Claude|Google|Gemini|Cloudflare|Modal|Apple|Amazon|Microsoft|Kraken/i,
    );
    expect(text).not.toMatch(
      /model|train|detector|neural|algorithm|\bAI\b|GPT/i,
    );
    // Discord carries our messages. It is named for that and nothing else.
    expect(text.match(/[^.]*Discord[^.]*\./g)?.map((s) => s.trim())).toEqual([
      "Discord delivers our private messages and keeps its own copy.",
    ]);
    // Only the part on teaching speaks of it, and it names no day. "Game film" says
    // that an opponent is counted from league film.
    const teaching = HONE_PRIVACY.parts.filter((part) =>
      /teach|league/i.test(part.lines.join(" ")),
    );
    expect(teaching.map((part) => part.title)).toEqual([
      "Game film",
      "Teaching",
    ]);
    expect(text).not.toMatch(/20\d\d|January|December/);
    expect(new Set(text.match(/\S+@\S+?(?=\.?(\s|$))/g))).toEqual(
      new Set(["support@sharpen.here"]),
    );
  });
});

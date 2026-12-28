import { runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { REVIEW_USER } from "../src/review/club";
import { drillsFor } from "../src/team/coaching/next-step";
import { stepKey } from "../src/team/coaching/rating-types";
import { stepList } from "../src/team/coaching/steps";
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

const member = "100000000000000011";
const alternate = "100000000000000012";
const admin = "100000000000000013";
const origin = "https://sharpen.example";
const SECRET = "a comment nobody reads";
const [step] = stepList.steps;
const drill = step && drillsFor(step)[0];
if (!step || !drill) throw new Error("No step");
const subject = stepKey(step.id, drill.id);

const db = <T>(read: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => read(state.storage.sql));
const rows = () =>
  db((sql) =>
    sql
      .exec("SELECT person_id,role,verdict,comment FROM hone_ratings")
      .toArray(),
  );

async function setup() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      alternateRoleId: alternate,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES('t','Blues'),('u','Whites')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t',?,'fixture',0)",
      member,
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES('t',1,1,1),('u',1,1,1)",
    );
    sql.exec("INSERT INTO people(id,name) VALUES('p','Skater')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'p',?)",
      ...[userId, JSON.stringify([member])],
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
        { id: admin, name: "Admin", permissions: "8" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected provider request");
  });
  const session = await signedIn({ id: userId });
  const send = (
    app: string,
    body: object | undefined,
    { cookie, csrf } = session,
    from = origin,
  ) =>
    SELF.fetch(`${origin}/api/${app}/hone/rating?guild=${guildId}&team=t`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: cookie,
        Origin: from,
        "Content-Type": "application/json",
        "X-CSRF-Token": csrf,
      },
      body: body && JSON.stringify({ team: "t", subject, ...body }),
    });
  const read = (app: string) =>
    SELF.fetch(`${origin}/api/${app}/hone?guild=${guildId}&team=t`, {
      headers: { Cookie: session.cookie },
    });
  const as = (...next: string[]) => {
    roles = next;
    vi.setSystemTime(Date.now() + 61_000);
  };
  return { send, read, as, session };
}

describe("The address of a thumb", () => {
  it("keeps it from the player's page and the Captain's, and no answer holds the comment", async () => {
    const logs = (["log", "info", "warn", "error"] as const).map((name) =>
      vi.spyOn(console, name),
    );
    const { send, read, as } = await setup();
    const answers: string[] = [];
    for (const [app, roles, role] of [
      ["player", [member], "player"],
      ["gameday", [member, alternate], "captain"],
      ["team", [member, admin], "coach"],
    ] as const) {
      as(...roles);
      const reply = await send(app, { verdict: "down", comment: SECRET });
      expect([app, reply.status]).toEqual([app, 200]);
      const text = await reply.text();
      expect(JSON.parse(text)).toEqual({
        rating: { verdict: "down", noted: true },
      });
      expect(await rows()).toEqual([
        { person_id: "p", role, verdict: "down", comment: SECRET },
      ]);
      const page = await read(app);
      expect(page.status).toBe(200);
      answers.push(text, await page.text());
      if (app !== "team")
        expect(JSON.parse(answers.at(-1) ?? "")).toMatchObject({
          rate: { mine: { [subject]: { verdict: "down", noted: true } } },
        });
      expect(await (await send(app, { verdict: null })).json()).toEqual({
        rating: null,
      });
      expect(await rows()).toEqual([]);
    }
    await send("team", { verdict: "up", comment: SECRET });
    expect(answers.join("\n")).not.toContain(SECRET);
    for (const log of logs)
      expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
    expect(JSON.stringify(outbound.mock.calls)).not.toContain(SECRET);
    // One place alone holds it.
    const holding = await db((sql) =>
      sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'",
        )
        .toArray()
        .map(({ name }) => name)
        .filter((name) =>
          JSON.stringify(
            sql.exec(`SELECT * FROM "${name}"`).toArray(),
          ).includes(SECRET),
        ),
    );
    expect(holding).toEqual(["hone_ratings"]);
  });

  it("refuses a missing or strange session, another site, a guest of the review and a bad request", async () => {
    const { send, session } = await setup();
    const good = { verdict: "up" };
    const status = async (...call: Parameters<typeof send>) =>
      (await send(...call)).status;
    expect(await status("player", undefined)).toBe(405);
    expect(await status("player", good, { ...session, cookie: "" })).toBe(401);
    expect(await status("player", good, { ...session, csrf: "bad" })).toBe(403);
    expect(await status("player", good, session, "https://other.example")).toBe(
      403,
    );
    const guest = await signedIn({ id: REVIEW_USER }, { audience: "review" });
    expect(await status("player", good, guest)).toBe(401);
    for (const bad of [
      {},
      { ...good, verdict: "maybe" },
      { ...good, person: "somebody" },
      { ...good, reason: "notUseful" },
      { verdict: "down", comment: "x".repeat(301) },
    ])
      expect([bad, await status("player", bad)]).toEqual([bad, 400]);
    // A player's page alone, a team that is not theirs, and what is not there.
    expect(await status("gameday", good)).toBe(404);
    expect(await status("team", good)).toBe(404);
    expect(await status("player", { ...good, team: "u" })).toBe(404);
    expect(await status("player", { ...good, subject: "play:a.us.b" })).toBe(
      404,
    );
    expect(await rows()).toEqual([]);
  });

  it("takes 120 an hour", async () => {
    const { send } = await setup();
    for (let i = 0; i < 120; i++) await send("player", { verdict: null });
    const refused = await send("player", { verdict: "up" });
    expect(refused.status).toBe(429);
    expect(await rows()).toEqual([]);
  });
});

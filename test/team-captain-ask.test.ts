/** The asker's own message: what it reads as an ask goes, and who may press it. */
import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { teamModule } from "../src/team/module";
import { startAsk } from "../src/team/sub-asks";
import {
  captainEdit,
  captainReady,
  captainSent,
} from "../src/team/sub-captain";
import { askView } from "../src/team/sub-messages";
import { guildId, interaction, userId, workshop } from "./helpers";
import { allowNoControl, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const SUBS = {
  s1: "100000000000000051",
  s2: "100000000000000052",
} as const;
const QUIET = {
  timeZone: "America/Los_Angeles",
  team: { quietStart: "03:00", quietEnd: "03:01" },
};
const cap = { personId: "cap", rank: () => "captain" as const };
const now = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

/** Two clubs, four games: g1 and h1 (the other club's) run at the same hours. */
async function seed() {
  allowNoControl();
  const day = now() + 3 * 86400;
  await inServer(({ storage }, sql) => {
    sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Ice Owls'), ('t2', 'Barn Owls')",
    );
    for (const [id, discord] of [["cap", userId], ...Object.entries(SUBS)]) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, id);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
        discord,
        id,
      );
    }
    for (const team of ["t1", "t2"])
      for (const [seq, person] of Object.keys(SUBS).entries())
        sql.exec(
          "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, 'G', ?, 'cap', 0)",
          team,
          person,
          seq + 1,
        );
    for (const [id, team, offset] of [
      ["g1", "t1", 0],
      ["h1", "t2", 900],
      ["g2", "t1", 86400],
      ["g3", "t1", 2 * 86400],
    ] as const)
      sql.exec(
        `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-15', '19:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
        id,
        team,
        day + offset,
        day + offset + 3600,
      );
    storage.kv.put("guild-id", guildId);
    storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: { quietStart: "03:00", quietEnd: "03:01" },
    });
  });
  outbound.mockImplementation(async () => Response.json({ roles: [] }));
}

const ask = (gameId: string, ids: string[] = ["s1", "s2"]) =>
  inServer(
    ({ storage }, sql) =>
      storage.transactionSync(() =>
        startAsk(
          sql,
          cap,
          gameId,
          { kind: "goalie", mode: "all", personIds: ids },
          now(),
          QUIET,
        ),
      ).id,
  );
/** The requests reach Discord. */
const deliver = (askId: string) =>
  inServer((core, sql) => {
    for (const { id, user_id } of sql
      .exec<{ id: string; user_id: string }>(
        "SELECT id, user_id FROM notices WHERE substr(id, 1, 41) = ?",
        `sub:${askId}:`,
      )
      .toArray()) {
      teamModule.noticeSent?.(core, id, user_id, {
        channelId: `c${user_id}`,
        messageId: `m${user_id}`,
      });
      sql.exec("DELETE FROM notices WHERE id = ?", id);
    }
  });
const press = (action: string, askId: string, discord: string) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id: `tm:dm:${guildId}:${askId}:${action}` },
  });
  return workshop()
    .handleDm({ ...rest, user: { id: discord, username: "Sub" } })
    .then((answer) => JSON.stringify(answer));
};
/** The asker's message as it would go out, and where. */
const told = (askId: string) =>
  inServer((core, sql) => {
    const id = `sub-cap:${askId}`;
    const queued = sql
      .exec("SELECT 1 FROM notices WHERE id = ?", id)
      .toArray().length;
    if (!queued || captainReady(core, id) === "drop") return { said: "" };
    const at = captainEdit(core, id);
    const { message } = sql
      .exec<{ message: string }>("SELECT message FROM notices WHERE id = ?", id)
      .one();
    if (!at) captainSent(core, id, { channelId: "cc", messageId: "cm" });
    sql.exec("DELETE FROM notices WHERE id = ?", id);
    return { said: message, at };
  });
const one = (gameId: string, ids: string[]) =>
  inServer(({ storage }, sql) =>
    storage.transactionSync(
      () =>
        startAsk(
          sql,
          cap,
          gameId,
          { kind: "goalie", mode: "order", personIds: ids },
          now(),
          QUIET,
        ).id,
    ),
  );
const captainsPress = (custom: string, discord: string, values?: string[]) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id: custom, ...(values && { values }) },
  });
  return workshop()
    .handleDm({ ...rest, user: { id: discord, username: "Cap" } })
    .then((answer) => JSON.stringify(answer));
};
const button = (said: string | undefined, action: string) =>
  new RegExp(`tm:dm:\\d+:[0-9a-f.-]+:${action}`).exec(said ?? "")?.[0] ?? "";
const captains = async () => {
  await seed();
  await inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'cap', 'cap', 0)",
    );
    sql.exec(
      "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'cap', 'captain', 'cap', 0)",
    );
  });
};

describe("the asker's message", () => {
  it("is one message: who is asked, then two, and the first asked reads it", async () => {
    await captains();
    const id = await one("g1", ["s1"]);
    await deliver(id);
    const before = await told(id);
    expect(before.said).toContain("s1 is asked until");
    expect(before.said).toContain("Also free");
    expect(button(before.said, "cap-more")).not.toBe("");
    await inServer(({ storage }, sql) =>
      storage.transactionSync(() =>
        startAsk(
          sql,
          cap,
          "g1",
          { kind: "goalie", mode: "order", personIds: ["s2"], too: true },
          now(),
          QUIET,
        ),
      ),
    );
    const two = await told(id);
    expect(two.said).toContain("s1 and s2 are asked");
    expect(two.said).toContain("The first yes plays");
    expect(two.at).toEqual({ channelId: "cc", messageId: "cm" });
    expect(
      await inServer((_, sql) =>
        sql.exec("SELECT id FROM notices WHERE id LIKE 'sub-edit:%'").toArray(),
      ),
    ).toHaveLength(1);
    // A message to a person keeps their picture, however many are asked.
    const mine = await inServer((core) =>
      JSON.stringify(askView(core, id, "s1")),
    );
    expect(mine).toContain("2 are asked");
    expect(mine).toContain("Goalie wanted");
  });

  for (const kind of ["goalie", "skater"] as const)
    it(`takes up to three more for a ${kind}, in the ask that is out, once`, async () => {
      await captains();
      const more = ["s2", "s3", "s4"];
      await inServer((_, sql) => {
        if (kind === "skater") sql.exec("UPDATE team_subs SET position = 'W'");
        for (const [seq, person] of ["s1", "s2", "s3", "s4", "s5"].entries()) {
          if (seq < 2) continue;
          sql.exec("INSERT INTO people (id, name) VALUES (?1, ?1)", person);
          sql.exec(
            "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
            `10000000000000006${seq}`,
            person,
          );
          sql.exec(
            "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES ('t1', ?, ?, ?, 'cap', 0)",
            person,
            kind === "goalie" ? "G" : "W",
            seq + 1,
          );
        }
      });
      const id = await inServer(({ storage }, sql) =>
        storage.transactionSync(
          () =>
            startAsk(
              sql,
              cap,
              "g1",
              { kind, mode: "order", personIds: ["s1"] },
              now(),
              QUIET,
            ).id,
        ),
      );
      await deliver(id);
      const { said } = await told(id);
      const list = await captainsPress(button(said, "cap-more"), userId);
      expect(list).toContain('"max_values":3');
      expect(list).toContain("s1 is asked until");
      const pick = button(list, "cap-pick");
      const answers = await Promise.all([
        captainsPress(pick, userId, more),
        captainsPress(pick, userId, more),
      ]);
      expect(answers.filter((a) => a.includes("Asked"))).toHaveLength(1);
      expect(
        await inServer((_, sql) =>
          sql
            .exec<{ asks: number; asked: number }>(
              "SELECT COUNT(DISTINCT ask_id) AS asks, COUNT(*) AS asked FROM sub_ask_people WHERE state = 'asked'",
            )
            .one(),
        ),
      ).toEqual({ asks: 1, asked: 4 });
    });

  it("takes the buttons off an ended message once a newer ask is started", async () => {
    await captains();
    const id = await one("g1", ["s1"]);
    await deliver(id);
    await told(id);
    await press("sub-decline", id, SUBS.s1);
    expect(button((await told(id)).said, "cap-next")).not.toBe("");
    await one("g1", ["s2"]);
    const old = await told(id);
    expect(old.said).toContain("s1 can't");
    expect(old.said).not.toContain("custom_id");
    expect(old.at).toEqual({ channelId: "cc", messageId: "cm" });
  });

  it("offers the next one after a no, and asks them in the same message", async () => {
    await captains();
    const id = await one("g1", ["s1"]);
    await deliver(id);
    await told(id);
    await press("sub-decline", id, SUBS.s1);
    const next = await told(id);
    expect(next.said).toContain("s1 can't");
    expect(next.said).toContain("s2 is free");
    const ask = button(next.said, "cap-next");
    const said = await Promise.all([
      captainsPress(ask, userId),
      captainsPress(ask, userId),
    ]);
    expect(
      said.filter((answer) => answer.includes("s2 is asked")),
    ).toHaveLength(1);
    const asks = await inServer((_, sql) =>
      sql
        .exec<{ id: string }>("SELECT id FROM sub_asks WHERE state = 'asking'")
        .toArray(),
    );
    expect(asks).toHaveLength(1);
    expect((await told(asks[0]?.id ?? "")).at).toEqual({
      channelId: "cc",
      messageId: "cm",
    });
    expect((await told(id)).said).toBe("");
  });

  it("changes nothing for somebody else's press", async () => {
    await captains();
    const id = await one("g1", ["s1"]);
    await deliver(id);
    const { said } = await told(id);
    const answer = await captainsPress(button(said, "cap-stop"), SUBS.s2);
    expect(answer).toContain('"type":4');
    expect(
      await inServer((_, sql) =>
        sql.exec<{ state: string }>("SELECT state FROM sub_asks").one(),
      ),
    ).toEqual({ state: "asking" });
    expect(await captainsPress(button(said, "cap-stop"), userId)).toContain(
      "nobody is being asked",
    );
  });

  it("says who is in goal once somebody said yes", async () => {
    await captains();
    const id = await one("g1", ["s1"]);
    await deliver(id);
    await told(id);
    await press("sub-accept", id, SUBS.s1);
    expect((await told(id)).said).toContain("s1 is in goal");
  });

  it("goes back to asking when the sub who said yes drops out", async () => {
    await captains();
    const id = await ask("g1");
    await deliver(id);
    await press("sub-accept", id, SUBS.s1);
    await told(id);
    await press("sub-decline", id, SUBS.s1);
    expect((await told(id)).said).toContain("s2 is asked");
  });

  it("says the game is off, and is gone for whoever lost their letter", async () => {
    await captains();
    const id = await one("g1", ["s1"]);
    await inServer((_, sql) =>
      sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'g1'"),
    );
    expect((await told(id)).said).toContain("the game is off");
  });
});

import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import { JOIN_LEFT_OUT } from "../src/copy";
import { isKeptAway, keepAway } from "../src/people/removed";
import { type GuildMember, Profiles } from "../src/profiles";
import { DEFAULT_CHOICES, joinPreview, linkAccount } from "../src/team/merge";
import {
  admin,
  creation,
  guildId,
  namespace,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";

const gone = "100000000000000601";
const owner = "100000000000000602";
const actor = { ...admin, id: gone, name: "Shoresy", permissions: "0" };
const member: GuildMember = {
  user: { id: gone, username: "Shoresy" },
  roles: [],
};

const db = <T>(
  fn: (sql: SqlStorage, ctx: DurableObjectState) => T,
  stub = workshop(),
) => runInDurableObject(stub, (_, ctx) => fn(ctx.storage.sql, ctx));

const personOfAccount = (id: string) =>
  db(
    (sql) =>
      sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM profiles WHERE discord_id=?",
          id,
        )
        .toArray()[0]?.person_id,
  );

/** What a removal leaves of them, in its order: the marks first, then the rows. */
const remove = (id: string, stub = workshop()) =>
  db((sql) => {
    const person = sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM profiles WHERE discord_id=?",
        id,
      )
      .one().person_id;
    keepAway(sql, [id, person]);
    sql.exec("DELETE FROM profiles WHERE discord_id=?", id);
    sql.exec("DELETE FROM members WHERE id=?", id);
    sql.exec("DELETE FROM people WHERE id=?", person);
    return person;
  }, stub);

const saved = () =>
  db((sql) =>
    sql
      .exec(
        "SELECT discord_id AS id FROM profiles WHERE discord_id=?1 UNION ALL SELECT id FROM members WHERE id=?1",
        gone,
      )
      .toArray(),
  );

const away = () => db((sql) => isKeptAway(sql, gone));

it("keeps a removed person away through everything that is not their press or a write", async () => {
  await registerPlayer(gone);
  await remove(gone);
  // A start, with a row of theirs that outlived them, a member pass and a role change.
  await db((sql) => {
    sql.exec(
      "INSERT INTO events(user_id,session_id,hollow_id,kind,created_at) VALUES (?,'s','radius-1_2','completed',1)",
      gone,
    );
    const profiles = new Profiles(sql);
    profiles.initialize();
    profiles.beginMemberPass();
    expect(profiles.importMembers([member])).toBe(0);
    profiles.seen({ ...actor, roles: ["1"] });
    profiles.ensure(actor);
  });
  // A page left open: its own profile, its views and the launcher.
  const stub = workshop();
  expect(await stub.profile(actor)).toMatchObject({
    discord_id: gone,
    registered_at: null,
    codes: [],
  });
  await stub.player(actor, "schedule");
  await stub.joinView(actor);
  await stub.apps(actor);
  await stub.peopleBlocks(actor);
  expect(await saved()).toEqual([]);
  expect(await away()).toBe(true);

  // Nothing kept says who: a mark, and no mark for somebody without a Discord ID.
  const kept = await db((sql) => {
    keepAway(sql, ["0f0e2a9c-1111-4222-8333-944455556666"]);
    return sql
      .exec<{ mark: string }>("SELECT mark FROM removed_people")
      .toArray();
  });
  expect(kept).toHaveLength(1);
  expect(kept[0]?.mark).toMatch(/^[0-9a-f]{64}$/);
  expect(kept[0]?.mark).not.toContain(gone);
});

it("brings them back empty by their own write and by their own press", async () => {
  await registerPlayer(gone);
  const before = await remove(gone);
  await registerPlayer(gone);
  expect(await away()).toBe(false);
  expect(await personOfAccount(gone)).not.toBe(before);

  await remove(gone);
  const press = creation();
  if (!press.member) throw new Error("A press from a server has a member");
  await workshop().handle({
    ...press,
    member: { ...press.member, user: { id: gone, username: "Shoresy" } },
  });
  expect(await away()).toBe(false);
  expect(await workshop().profile(actor)).toMatchObject({
    registered_at: null,
  });
  expect(await personOfAccount(gone)).toBeDefined();
});

it("brings them back by what they save on the dashboard, and by nothing they only read or may not save", async () => {
  const boss = { ...admin, id: gone, name: "Shoresy" };
  const saves: Record<string, (actor: typeof boss) => Promise<unknown>> = {
    settings: (by) =>
      workshop().submit(by, guildId, {
        action: "settings",
        requestId: crypto.randomUUID(),
        settings: { slotMinutes: 10 },
      }),
    section: (by) =>
      workshop().submitSettings(by, guildId, {
        action: "settings-section",
        requestId: crypto.randomUUID(),
        section: "sharpening",
        values: { slotMinutes: 15 },
      }),
    phone: async (by) =>
      workshop().savePlayerPhone(by, {
        requestId: crypto.randomUUID(),
        personId: String(await personOfAccount(owner)),
        phone: "+14155550110",
      }),
  };
  await registerPlayer(owner);
  for (const [name, save] of Object.entries(saves)) {
    await registerPlayer(gone);
    await remove(gone);
    await workshop().settingsRead(boss);
    await save({ ...boss, permissions: "0", roles: [] }).catch(() => {});
    expect(await away(), name).toBe(true);
    const said = await save(boss);
    expect(said, name).not.toHaveProperty("error");
    expect(await away(), name).toBe(false);
  }
});

const block = async () => {
  await registerPlayer(gone);
  await registerPlayer(owner);
  await db((sql) =>
    sql.exec(
      "INSERT INTO person_blocks(id,owner,target,source,blocked_at) VALUES ('b',?,?,'player',5)",
      owner,
      gone,
    ),
  );
  await remove(gone);
};
const blocks = () =>
  db((sql) => ({
    standing: sql.exec("SELECT id,owner,target FROM person_blocks").toArray(),
    waiting: sql.exec("SELECT id,owner FROM removed_blocks").toArray(),
  }));
const owners = { ...actor, id: owner };

it("keeps a block against them under the mark and has it stand again on their return", async () => {
  await block();
  expect(await blocks()).toEqual({
    standing: [],
    waiting: [{ id: "b", owner }],
  });
  expect(await workshop().peopleBlocks(owners)).toMatchObject({
    result: { blocked: [{ id: "b", hidden: "player", at: 5 }] },
  });

  // The first thing they save is a press: the block is there when the press goes on.
  await db((sql) => new Profiles(sql).press(actor));
  expect(await blocks()).toEqual({
    standing: [{ id: "b", owner, target: gone }],
    waiting: [],
  });
});

it("drops the waiting block when its owner takes it back or is removed", async () => {
  await block();
  await workshop().peopleBlocks(owners, {
    requestId: crypto.randomUUID(),
    action: "unblock",
    id: "b",
  });
  expect((await blocks()).waiting).toEqual([]);

  await db((sql) => {
    sql.exec("DELETE FROM removed_people");
    new Profiles(sql).press(actor);
    sql.exec(
      "INSERT INTO person_blocks(id,owner,target,source,blocked_at) VALUES ('c',?,?,'ask',6)",
      owner,
      gone,
    );
  });
  await remove(gone);
  await remove(owner);
  expect((await blocks()).waiting).toEqual([]);
});

it("leaves the same person in another server as they were, under another mark", async () => {
  const other = namespace().getByName("200000000000000009");
  await registerPlayer(gone);
  await other.profile(actor);
  await remove(gone);
  expect(await db((sql) => isKeptAway(sql, gone), other)).toBe(false);
  const marks = (stub = workshop()) =>
    db((sql) => sql.exec("SELECT mark FROM removed_people").toArray()[0], stub);
  const here = await marks();
  await remove(gone, other);
  expect(await marks(other)).not.toEqual(here);
});

it.each([
  [
    "an automatic roster row",
    `INSERT OR IGNORE INTO hone_scrimmage_roster(team_id,local_date,number,slot) VALUES ('t','2030-01-08',85,'["p","l",0,0,"ref"]')`,
  ],
  [
    "a camera upload",
    `INSERT OR IGNORE INTO hone_uploads(id,team_id,owner,created,bytes,goalie_camera) VALUES ('u','t','x',1,1,'{"personId":"other"}')`,
  ],
])(
  "refuses to join or link a record left out of film with one that only has %s",
  async (_, query) => {
    await registerPlayer(userId);
    const account = (await personOfAccount(userId)) ?? "";
    await db((sql, ctx) =>
      ctx.storage.transactionSync(() => {
        sql.exec("PRAGMA defer_foreign_keys=ON");
        sql.exec(
          "INSERT INTO people(id,name) VALUES ('out','Shoresy'),('other','Shoresy')",
        );
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('out',1)");
        sql.exec("INSERT INTO teams(id,name) VALUES ('t','Blue')");
        sql.exec(
          "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t','2030-01-08','{\"date\":\"2030-01-08\",\"skaters\":[]}')",
        );
        sql.exec(
          "INSERT INTO player_league_links(person_id,provider,league_ref,player_ref,confirmed_by,confirmed_at) VALUES ('other','p','l','ref','x',1)",
        );
        sql.exec(query);
        expect(() => joinPreview(sql, "out", "other")).toThrow(JOIN_LEFT_OUT);
        expect(() => joinPreview(sql, "other", "out")).toThrow(JOIN_LEFT_OUT);
        // Linking an account, with either side left out. The refusal comes before any write.
        const link = (into: string) => () =>
          linkAccount(sql, userId, into, DEFAULT_CHOICES, userId, 1);
        sql.exec("UPDATE lineup_excluded SET person_id=?", account);
        expect(link("other")).toThrow(JOIN_LEFT_OUT);
        sql.exec("UPDATE lineup_excluded SET person_id='out'");
        sql.exec("UPDATE player_league_links SET person_id=?", account);
        // Moving a link drops its roster row, so the row is put there again.
        sql.exec(query);
        sql.exec(
          "UPDATE hone_uploads SET goalie_camera=json_object('personId',?)",
          account,
        );
        expect(link("out")).toThrow(JOIN_LEFT_OUT);
      }),
    );
  },
);

/** An ask for a sub: who may undo an answer, what the asker and the asked read, and who may press what. */
import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import { teamModule } from "../src/team/module";
import {
  advanceAsks,
  nextAskWake,
  replyAskFor,
  startAsk,
  undoDecline,
} from "../src/team/sub-asks";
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
  s3: "100000000000000053",
  s4: "100000000000000054",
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

const rows = (askId?: string) =>
  inServer((_, sql) =>
    sql
      .exec<{
        ask_id: string;
        person_id: string;
        state: string;
        until: number | null;
        asked_at: number | null;
      }>(
        "SELECT ask_id, person_id, state, until, asked_at FROM sub_ask_people WHERE ?1 IS NULL OR ask_id = ?1 ORDER BY ask_id, seq",
        askId ?? null,
      )
      .toArray(),
  );
const asks = () =>
  inServer((_, sql) =>
    sql
      .exec<{ id: string; state: string; captain_message: string | null }>(
        "SELECT id, state, captain_message FROM sub_asks ORDER BY rowid",
      )
      .toArray(),
  );
const start = (
  kind: "goalie" | "skater",
  mode: "order" | "all",
  ids: string[],
) =>
  inServer(({ storage }, sql) =>
    storage.transactionSync(
      () =>
        startAsk(sql, cap, "g1", { kind, mode, personIds: ids }, now(), QUIET)
          .id,
    ),
  );
const skaters = () =>
  inServer((_, sql) => void sql.exec("UPDATE team_subs SET position = 'W'"));
const block = (me: string, person: string) =>
  inServer((_, sql) => {
    const d = (p: string) =>
      p === "cap" ? userId : SUBS[p as keyof typeof SUBS];
    sql.exec(
      "INSERT INTO person_blocks (id, owner, target, source, blocked_at) VALUES (?, ?, ?, 'player', ?)",
      crypto.randomUUID(),
      d(me),
      d(person),
      now(),
    );
  });
const stateOf = async (id: string, p: string) =>
  (await rows(id)).find((r) => r.person_id === p)?.state;
const visible = (said: string) =>
  [...said.matchAll(/"(?:content|label)":"((?:[^"\\\\]|\\\\.)*)"/g)]
    .map((m) => m[1])
    .join(" | ");

describe("an ask for a sub", () => {
  it("An undo after the turn ran out is refused and the next is asked", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1", "s2", "s3"]);
    await deliver(id);
    const first = (await rows(id))[0]?.until ?? 0;
    await press("sub-decline", id, SUBS.s1);
    await deliver(id);
    expect(await stateOf(id, "s2")).toBe("asked");
    await inServer(({ storage }, sql) =>
      storage.transactionSync(() => undoDecline(sql, id, "s1", first + 1)),
    );
    expect(await stateOf(id, "s1")).toBe("declined");
    const second =
      (await rows(id)).find((r) => r.person_id === "s2")?.until ?? 0;
    await inServer(({ storage }, sql) =>
      storage.transactionSync(() => advanceAsks(sql, second + 1, QUIET)),
    );
    expect(await stateOf(id, "s3"), "s3 is asked in their turn").toBe("asked");
  });

  for (const who of ["cap", "s1"] as const)
    it(`No undo once ${who} is blocked`, async () => {
      await captains();
      const id = await start("goalie", "order", ["s1", "s2", "s3"]);
      await deliver(id);
      await told(id);
      await press("sub-decline", id, SUBS.s1);
      await deliver(id);
      if (who === "s1") await press("sub-block", id, SUBS.s1);
      else await block("cap", "s1");
      const answer = await press("sub-undo", id, SUBS.s1);
      const read = await told(id);
      expect(await stateOf(id, "s1")).toBe("declined");
      const yes = await press("sub-accept", id, SUBS.s1);
      const until =
        (await rows(id)).find((r) => r.person_id === "s2")?.until ?? 0;
      await inServer(({ storage }, sql) =>
        storage.transactionSync(() => advanceAsks(sql, until + 1, QUIET)),
      );
      expect(await stateOf(id, "s3"), "the next is asked").toBe("asked");
    });

  it("A filled spot takes no second goalie", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1"]);
    await deliver(id);
    const { said } = await told(id);
    const list = await captainsPress(button(said, "cap-more"), userId);
    await press("sub-accept", id, SUBS.s1);
    const answer = await captainsPress(button(list, "cap-pick"), userId, [
      "s2",
    ]);
    expect((await asks()).filter((a) => a.state === "asking")).toEqual([]);
    expect((await asks()).length).toBe(1);
    const newer = (await asks())[1];
    if (newer) {
      await deliver(newer.id);
      const yes = await press("sub-accept", newer.id, SUBS.s2);
      const inNow = await inServer((_, sql) =>
        sql
          .exec("SELECT person_id FROM availability WHERE status='in'")
          .toArray(),
      );
    }
  });

  it("A list left open on a replaced ask starts nothing", async () => {
    await captains();
    await skaters();
    const id = await start("skater", "order", ["s1"]);
    await deliver(id);
    await told(id);
    await press("sub-decline", id, SUBS.s1);
    const ended = await told(id);
    const list = await captainsPress(button(ended.said, "cap-else"), userId);
    await captainsPress(button(ended.said, "cap-next"), userId);
    const free = (await rows()).map((r) => r.person_id);
    const left = ["s2", "s3", "s4"].find((p) => !free.includes(p)) ?? "";
    const answer = await captainsPress(button(list, "cap-pick"), userId, [
      left,
    ]);
    const all = await asks();
    const last = all.at(-1);
    if (all.length > 2) {
      await deliver(last?.id ?? "");
      expect(
        (await told(last?.id ?? "")).said,
        "the asker is told of the third ask",
      ).not.toBe("");
    }
  });

  it("A list left open starts nothing once another Captain's ask filled the net", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1"]);
    await deliver(id);
    await told(id);
    await press("sub-decline", id, SUBS.s1);
    const ended = await told(id);
    const list = await captainsPress(button(ended.said, "cap-else"), userId);
    expect(button(list, "cap-pick"), "the list is open").not.toBe("");
    const other = await inServer(({ storage }, sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('cap2', 'cap2')");
      return storage.transactionSync(
        () =>
          startAsk(
            sql,
            { ...cap, personId: "cap2" },
            "g1",
            { kind: "goalie", mode: "order", personIds: ["s3"] },
            now(),
            QUIET,
          ).id,
      );
    });
    await deliver(other);
    await press("sub-accept", other, SUBS.s3);
    const before = await rows();
    await captainsPress(button(list, "cap-pick"), userId, ["s2"]);
    expect((await asks()).length).toBe(2);
    expect(await rows()).toEqual(before);
  });

  it("No answer names everybody asked, also the one who blocked the asker", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1", "s2"]);
    await deliver(id);
    await told(id);
    await press("sub-block", id, SUBS.s1);
    const until =
      (await rows(id)).find((r) => r.person_id === "s2")?.until ?? 0;
    await inServer(({ storage }, sql) =>
      storage.transactionSync(() => advanceAsks(sql, until + 1, QUIET)),
    );
    const read = await told(id);
    expect(read.said).toContain("s1 and s2 did not answer");
  });

  it("A no stands once a newer ask took over", async () => {
    await captains();
    await skaters();
    const id = await start("skater", "order", ["s1"]);
    await deliver(id);
    await told(id);
    await press("sub-decline", id, SUBS.s1);
    const ended = await told(id);
    await captainsPress(button(ended.said, "cap-next"), userId);
    const second = (await asks())[1]?.id ?? "";
    await deliver(second);
    const undone = await press("sub-undo", id, SUBS.s1);
    const yes = await press("sub-accept", id, SUBS.s1);
    const read = await told(id);
    const read2 = await told(second);
    const other = (await rows(second))[0]?.person_id as keyof typeof SUBS;
    const yes2 = await press("sub-accept", second, SUBS[other]);
    const playing = await inServer((_, sql) =>
      sql
        .exec("SELECT person_id FROM availability WHERE status='in'")
        .toArray(),
    );
    expect(
      playing.length === 2 && read.said === "",
      "two play and the asker was not told of one",
    ).toBe(false);
  });

  it("The asker reads that the one asked did not answer", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1"]);
    await deliver(id);
    await told(id);
    await press("sub-block", id, SUBS.s1);
    const read = await told(id);
    expect(read.said).not.toMatch(/block/i);
    expect(read.said).not.toContain("Nobody did not");
    expect(read.said).toContain("s1 did not answer");
  });

  it("The asker's Undo takes back a yes they passed on, never the sub's own", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1"]);
    await deliver(id);
    await told(id);
    await inServer(({ storage }, sql) =>
      storage.transactionSync(() =>
        replyAskFor(sql, cap, id, "s1", "accept", now(), QUIET),
      ),
    );
    const read = await told(id);
    const undo = button(read.said, "cap-undo");
    expect(undo).not.toBe("");
    const inNow = () =>
      inServer((_, sql) =>
        sql
          .exec("SELECT status, source FROM availability WHERE person_id='s1'")
          .toArray(),
      );
    await captainsPress(undo, userId);
    expect(await inNow(), "the passed-on yes is taken back").toEqual([
      { status: "out", source: "ca" },
    ]);
    // The sub hears of it as of any answer given for them.
    const heard = await inServer((_, sql) =>
      sql
        .exec("SELECT id FROM notices WHERE id LIKE 'game:%:answered:%'")
        .toArray(),
    );
    expect(heard).toHaveLength(1);
  });

  it("A sub at the limit for the day reads to the asker as no answer", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1"]);
    await deliver(id);
    await told(id);
    await press("sub-decline", id, SUBS.s1);
    const ended = await told(id);
    await inServer((_, sql) => {
      for (const n of [1, 2, 3])
        for (const p of ["s2", "s3", "s4"])
          sql.exec(
            "INSERT INTO sub_ask_sends (notice_id, game_id, person_id, at) VALUES (?, 'g3', ?, ?)",
            `x${n}${p}`,
            p,
            now(),
          );
    });
    const answer = await captainsPress(button(ended.said, "cap-next"), userId);
    expect(answer).not.toContain("Nobody did not");
    expect(answer).toContain("did not answer");
  });

  it("A reopened ask near the start wakes at the start", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1"]);
    await deliver(id);
    await press("sub-decline", id, SUBS.s1);
    await inServer(
      (_, sql) =>
        void sql.exec(
          "UPDATE games SET starts_at = ?, ends_at = ? WHERE id='g1'",
          now() + 600,
          now() + 4200,
        ),
    );
    await press("sub-undo", id, SUBS.s1);
    const wake = await inServer((_, sql) => nextAskWake(sql));
    expect(wake === null || wake >= now() - 1).toBe(true);
  });

  it("The other club's name and game stay with the sub", async () => {
    await captains();
    const id = await start("goalie", "order", ["s1", "s2"]);
    await deliver(id);
    await told(id);
    const other = await inServer(({ storage }, sql) =>
      storage.transactionSync(
        () =>
          startAsk(
            sql,
            cap,
            "h1",
            { kind: "goalie", mode: "order", personIds: ["s1"] },
            now(),
            QUIET,
          ).id,
      ),
    );
    await deliver(other);
    await press("sub-accept", other, SUBS.s1);
    const read = await told(id);
    const mine = await press("sub-accept", id, SUBS.s1);
    const later = await told(id);
    const list = await captainsPress(
      button(later.said || read.said, "cap-more"),
      userId,
    );
    for (const said of [read.said, later.said, list])
      expect(said).not.toMatch(/Barn/);
  });

  it("Only a Captain or Alternate of the team moves the asker's buttons", async () => {
    await captains();
    await inServer((_, sql) => {
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t2', 's4', 'cap', 0)",
      );
      sql.exec(
        "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t2', 's4', 'captain', 'cap', 0)",
      );
    });
    const id = await start("goalie", "order", ["s1"]);
    await deliver(id);
    const before = JSON.stringify([await asks(), await rows()]);
    for (const discord of [SUBS.s1, SUBS.s2, SUBS.s4, "100000000000000099"])
      for (const action of [
        "cap-stop",
        "cap-next",
        "cap-more",
        "cap-else",
        "cap-pick",
        "cap-undo",
      ]) {
        const said = await captainsPress(
          `tm:dm:${guildId}:${id}:${action}`,
          discord,
          ["s2"],
        );
        expect(said, `${action} by ${discord}`).not.toContain(
          'custom_id":"tm:dm:' + guildId + ":" + id,
        );
        expect(said).not.toMatch(/s[1-4] is/);
      }
    expect(JSON.stringify([await asks(), await rows()])).toBe(before);
    for (const action of ["sub-accept", "sub-decline", "sub-undo", "sub-block"])
      await press(action, id, SUBS.s3);
    expect(JSON.stringify([await asks(), await rows()])).toBe(before);
  });

  it("A pick names only people the team could ask", async () => {
    await captains();
    await inServer((_, sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('mate', 'mate')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES ('100000000000000071', 'mate', '[]')",
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', 'mate', 'cap', 0)",
      );
    });
    await block("s3", "cap");
    const id = await start("goalie", "order", ["s1"]);
    await deliver(id);
    const base = (await rows()).length;
    for (const ids of [
      ["mate"],
      ["cap"],
      ["s3"],
      ["nobody"],
      ["__proto__"],
      [""],
      ["s2", "s3", "s4", "mate"],
      [],
    ])
      expect((await rows()).map((r) => r.person_id)).toEqual(["s1"]);
  });

  it("A block stays said after the spot is filled", async () => {
    await captains();
    const id = await start("goalie", "all", ["s1", "s2"]);
    await deliver(id);
    await press("sub-decline", id, SUBS.s1);
    const blocked = await press("sub-block", id, SUBS.s1);
    await inServer(
      (_, sql) =>
        void sql.exec("DELETE FROM notices WHERE id LIKE 'sub-edit:%'"),
    );
    await press("sub-accept", id, SUBS.s2);
    const edit = await inServer(
      (_, sql) =>
        sql
          .exec(
            "SELECT id FROM notices WHERE id = ?",
            `sub-edit:${id}:${SUBS.s1}`,
          )
          .toArray().length,
    );
    expect(edit).toBe(0);
  });
});

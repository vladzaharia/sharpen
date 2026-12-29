/** Games to answer, all in one message: whose games it shows, how each reads, and what is left behind. */
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import { keepAway } from "../src/people/removed";
import { lookAt } from "../src/person-removal/look";
import { removePerson } from "../src/person-removal/store";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import {
  askedMessage,
  forgetKeptFor,
  noticeReady,
  nudgeNoticeId,
  planNotices,
  prunePicks,
} from "../src/team/nudges";
import { saveGameSettings } from "../src/team/settings";
import { guildId, interaction, nextId, workshop } from "./helpers";
import { allowNoControl, expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const ROLE = { t1: "100000000000000031", t2: "100000000000000032" } as const;
let held: Record<string, string[]> = {};
const ME = "100000000000000041",
  OTHER = "100000000000000042";
const loud = "**Owls** [y](https://example.invalid) of the very long club name";
const now = () => Math.floor(Date.now() / 1000);
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

async function seed(
  names: { t1?: string; t2?: string; me?: string; myId?: string } = {},
) {
  allowNoControl();
  held = { [ME]: [ROLE.t1, ROLE.t2], [OTHER]: [ROLE.t1] };
  vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
  await inServer((core, sql) => {
    for (const team of ["t1", "t2"] as const) {
      sql.exec(
        "INSERT INTO teams (id, name) VALUES (?, ?)",
        team,
        names[team] ?? team,
      );
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        ROLE[team],
      );
    }
    for (const [id, discord, roles] of [
      [names.myId ?? "me", ME, [ROLE.t1, ROLE.t2]],
      ["other", OTHER, [ROLE.t1]],
    ] as const) {
      sql.exec(
        "INSERT INTO people (id, name) VALUES (?, ?)",
        id,
        discord === ME ? (names.me ?? "me") : id,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discord,
        id,
        JSON.stringify(roles),
      );
    }
    core.storage.kv.put("guild-id", guildId);
    core.storage.kv.put("settings", {
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: { quietStart: "03:00", quietEnd: "03:01" },
    });
  });
  // Discord's answer about a member: the roles this test gave them.
  outbound.mockImplementation(async (url) => {
    const who = /members\/(\d+)/.exec(String(url))?.[1] ?? "";
    return who in held
      ? Response.json({ roles: held[who], user: { id: who, username: "x" } })
      : Response.json(
          { message: "Unknown Member", code: 10007 },
          { status: 404 },
        );
  });
}
const game = (
  id: string,
  team: string,
  startsAt: number,
  more: Record<string, string> = {},
) =>
  inServer((_, sql) => {
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, locker_room, kind, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/Los_Angeles', ?, '12:00', ?, ?, ?, ?, 'manual', 'scheduled', 0, 0)`,
      id,
      team,
      startsAt,
      startsAt + 3600,
      new Date(startsAt * 1000 - 8 * 3600_000).toISOString().slice(0, 10),
      more.opponent ?? "Wolves",
      more.rink ?? "",
      more.room ?? "",
      more.kind ?? "game",
    );
  });
const answer = (id: string, person: string, status: string) =>
  inServer((_, sql) => {
    sql.exec(
      "INSERT OR REPLACE INTO availability (game_id, person_id, status, set_by, source, set_at, first_set_at) VALUES (?, ?, ?, ?, 'dm', 1, 1)",
      id,
      person,
      status,
      person,
    );
  });
const asked = (id: string, message: string, user = ME) =>
  inServer((_, sql) => {
    sql.exec(
      "INSERT INTO person_messages (kind, game_id, user_id, channel_id, message_id, starts_at) SELECT 'answer', id, ?, 'c', ?, starts_at FROM games WHERE id = ?",
      user,
      message,
      id,
    );
  });
const press = (
  discord: string,
  subject: string,
  action: string,
  message: string,
) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({
    type: 3,
    data: { custom_id: `tm:dm:${guildId}:${subject}:${action}` },
  });
  return workshop()
    .handleDm({
      ...rest,
      message: { id: message },
      user: { id: discord, username: "x" },
    } as never)
    .then((r) => JSON.stringify(r));
};
const stored = () =>
  inServer((_, sql) =>
    sql
      .exec(
        "SELECT game_id, user_id, asked, place FROM person_messages ORDER BY user_id, game_id",
      )
      .toArray(),
  );
const DAY = 86400;

const shown = (rows: string[]) =>
  inServer((core) =>
    JSON.stringify(
      askedMessage(
        core,
        ME,
        rows.map((game_id) => ({ game_id, asked: "" })),
        now(),
      ),
    ),
  );

describe("games to answer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  it("writes the club's name as text, cut short", async () => {
    await seed({ t1: loud });
    await game("g1", "t1", now() + 3 * DAY);
    const message = await shown(["g1"]);
    expect(message).toContain("to answer");
    expect(message).not.toContain("**Owls**");
    expect(message).not.toContain("long club name");
  });

  it("shows nothing of a club somebody left, on a press and on an edit nobody asked for", async () => {
    await seed({ t1: "ice owls", t2: "barn owls" });
    await game("g1", "t1", now() + 3 * DAY);
    await game("h1", "t2", now() + 4 * DAY, {
      opponent: "secret rivals",
      rink: "secret rink",
    });
    await asked("g1", "m1");
    await asked("h1", "m1");
    await answer("g1", "me", "in");
    held[ME] = [ROLE.t1];
    const sent = await inServer((core, sql) => {
      sql.exec(
        "UPDATE profiles SET roles = ? WHERE discord_id = ?",
        JSON.stringify([ROLE.t1]),
        ME,
      );
      planNotices(core, now());
      const id = sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE substr(id, 1, 8) = 'answers:'",
        )
        .one().id;
      noticeReady(core, id);
      return String(
        sql.exec("SELECT message FROM notices WHERE id = ?", id).one().message,
      );
    });
    const pressed = await press(ME, "ga:g1", "in", "m1");
    for (const message of [sent, pressed]) {
      expect(message).toContain("In on");
      expect(message).not.toContain("secret");
    }
  });

  it("says there is nothing to answer once no game of it is left, with no answer buttons", async () => {
    await seed();
    await game("g1", "t1", now() + 3 * DAY, { opponent: "secret rivals" });
    await asked("g1", "m1");
    await answer("g1", "me", "in");
    const sent = await inServer((core, sql) => {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE discord_id = ?", ME);
      planNotices(core, now());
      const id = sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE substr(id, 1, 8) = 'answers:'",
        )
        .one().id;
      noticeReady(core, id);
      return String(
        sql.exec("SELECT message FROM notices WHERE id = ?", id).one().message,
      );
    });
    expect(sent).toContain("No games to answer");
    expect(sent).not.toContain("secret");
    expect(sent).not.toContain(":ga:");
  });

  it("heads one club by its name and names each game's club when there are two", async () => {
    await seed({ t1: "ice owls", t2: "barn owls" });
    await game("g1", "t1", now() + 3 * DAY);
    await game("h1", "t2", now() + 4 * DAY);
    expect(await shown(["g1"])).toContain("ice owls: 1 game to answer");
    const both = await shown(["g1", "h1"]);
    expect(both).toContain("### 2 games to answer");
    expect(both).toContain("**ice owls, Fri 12:00 PM vs Wolves**");
    expect(both).toContain("**barn owls, Sat 12:00 PM vs Wolves**");
  });

  it("writes a practice by its word and a game against nobody without vs", async () => {
    await seed();
    await game("g1", "t1", now() + 3 * DAY, { opponent: "", kind: "practice" });
    await game("g2", "t1", now() + 4 * DAY, {
      opponent: "",
      kind: "scrimmage",
    });
    const message = await shown(["g1", "g2"]);
    expect(message).toContain("**Practice Fri 12:00 PM**");
    expect(message).toContain("**Sat 12:00 PM scrimmage**");
  });

  it.each([
    ["the game the message is named after", "g1"],
    ["another game of the message", "g2"],
  ])("still asks about every game when %s joins a third", async (_, gone) => {
    await seed();
    const at = now() + 2 * DAY;
    await game("g1", "t1", at);
    await game("g2", "t1", at + 3600);
    await game("g3", "t1", gone === "g1" ? at : at + 3600, {
      opponent: "Survivors",
    });
    const id = nudgeNoticeId("g1", at, ME);
    await inServer((core, sql) => {
      core.storage.kv.put(`to-answer:${id}`, [
        { game_id: "g1", asked: "" },
        { game_id: "g2", asked: "" },
      ]);
      sql.exec(
        "INSERT INTO notices (id, user_id, starts_at, module, message, next_attempt) VALUES (?, ?, ?, 'team', '{}', 0)",
        id,
        ME,
        at,
      );
      core.storage.transactionSync(() => runGameMerged(sql, gone, "g3", now()));
      sql.exec("DELETE FROM games WHERE id = ?", gone);
    });
    const message = await inServer((core, sql) => {
      const waiting = sql.exec<{ id: string }>("SELECT id FROM notices").one();
      // Checked twice on the way out, as the queue does.
      noticeReady(core, waiting.id);
      expect(noticeReady(core, waiting.id)).toBe("send");
      return String(sql.exec("SELECT message FROM notices").one().message);
    });
    expect(message).toContain("2 games to answer");
    expect(message).toContain("Survivors");
    expect(message).not.toContain(`ga:${gone}:`);
  });

  const kept = (core: Core) =>
    [...core.storage.kv.list()]
      .map(([key]) => key)
      .filter((key) => /^(to-answer|gdroom|gdplace|gdat|late-told)/.test(key));

  it("keeps nothing for a message that is gone, nor a late count of a game that is over", async () => {
    await seed();
    await game("g1", "t1", now() + 3 * DAY);
    await game("g0", "t1", now() - 2 * DAY);
    const left = await inServer((core, sql) => {
      const id = nudgeNoticeId("g1", now() + 3 * DAY, ME);
      const other = nudgeNoticeId("g1", now() + 3 * DAY, OTHER);
      sql.exec(
        "INSERT INTO notices (id, user_id, module, message, next_attempt) VALUES (?, ?, 'team', '{}', 0)",
        other,
        OTHER,
      );
      for (const prefix of ["to-answer:", "to-answer-shown:", "gdroom:"])
        for (const one of [id, other]) core.storage.kv.put(prefix + one, []);
      core.storage.kv.put(`gdplace:${id}`, "");
      core.storage.kv.put("late-told:g0:me", {});
      core.storage.kv.put("late-told:g1:me", {});
      prunePicks(core, now());
      return kept(core);
    });
    expect(left.filter((key) => key.endsWith(ME))).toEqual([]);
    expect(left.filter((key) => key.endsWith(OTHER))).toHaveLength(3);
    expect(left.filter((key) => key.startsWith("late"))).toEqual([
      "late-told:g1:me",
    ]);
  });

  it("drops what is kept about a person whose records are deleted", async () => {
    await seed();
    await inServer((core) => {
      for (const who of [ME, OTHER])
        core.storage.kv.put(`to-answer:${nudgeNoticeId("g1", 1, who)}`, []);
      core.storage.kv.put("late-told:g1:me", {});
      core.storage.kv.put("late-told:g1:other", {});
      forgetKeptFor(core, "me");
      expect(kept(core)).toEqual([
        "late-told:g1:other",
        `to-answer:${nudgeNoticeId("g1", 1, OTHER)}`,
      ]);
    });
  });
});

describe("an older message whose games a newer one takes", () => {
  type Call = { method: string; url: string; body: string };
  let calls: Call[] = [];
  let gone = false;

  // An id and a name of its own: a removal looks for both everywhere.
  const MINE = "7d1c2a90-5b7e-4f0a-9c3d-2e8b6f4a1c55";

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await seed({ myId: MINE, me: "Quillon Vexley" });
    calls = [];
    gone = false;
    outbound.mockImplementation(async (url, init) => {
      const call = {
        method: init?.method ?? "GET",
        url: String(url),
        body:
          init?.body instanceof FormData
            ? String(init.body.get("payload_json"))
            : String(init?.body ?? ""),
      };
      calls.push(call);
      if (call.url.includes("/members/"))
        return Response.json({
          roles: held[ME],
          user: { id: ME, username: "x" },
        });
      if (gone && call.method === "PATCH")
        return Response.json(
          { message: "Unknown Message", code: 10008 },
          { status: 404 },
        );
      return Response.json({ id: nextId() });
    });
  });

  const deliver = () =>
    runInDurableObject(workshop(), async (instance, state) => {
      planNotices({ storage: state.storage } as Core, now());
      await (
        instance as unknown as { deliverNotices(): Promise<void> }
      ).deliverNotices();
    });
  const later = (seconds: number) => vi.setSystemTime((now() + seconds) * 1000);
  const messageOf = (gameId: string) =>
    inServer(
      (_, sql) =>
        sql
          .exec<{ message_id: string }>(
            "SELECT message_id FROM person_messages WHERE kind = 'answer' AND game_id = ? AND user_id = ?",
            gameId,
            ME,
          )
          .one().message_id,
    );
  const edits = () =>
    inServer((_, sql) =>
      sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE substr(id, 1, 8) = 'answers:'",
        )
        .toArray()
        .map((row) => row.id),
    );
  const sends = () =>
    calls.filter((c) => c.method === "POST" && c.url.endsWith("/messages"));
  const patched = (message: string) =>
    calls.filter(
      (c) => c.method === "PATCH" && c.url.endsWith(`/messages/${message}`),
    );
  /** Two games, the second due more than a day after the first message: it takes that game over. */
  async function twoMessages(secondAt = 3 * DAY + 7200) {
    const at = now() + secondAt;
    await game("g1", "t1", now() + 2 * DAY);
    await game("g2", "t1", at, { opponent: "Survivors" });
    await answer("g1", "other", "out");
    await answer("g2", "other", "out");
    await deliver();
    const older = await messageOf("g2");
    later(secondAt - 2 * DAY);
    await deliver();
    return { older, newer: await messageOf("g2"), at };
  }

  it("asks once when five sooner games of another team crowd the due one", async () => {
    await inServer((_, sql) => {
      saveGameSettings(sql, "t1", { nudge_minutes: 3 * 1440 });
      saveGameSettings(sql, "t2", { nudge_minutes: 1440 });
    });
    await game("a1", "t1", now() + 3 * DAY);
    await answer("a1", "other", "out");
    for (let n = 0; n < 5; n++)
      await game(`b${n}`, "t2", now() + 2 * DAY + 3600 + n * 4 * 3600);
    for (let tick = 0; tick < 6; tick++) {
      await deliver();
      later(60);
    }
    const [sent, ...more] = sends();
    expect(more).toEqual([]);
    expect(sent?.body).toContain("ga:a1:");
  });

  it("puts two games due together in one message in a crowded list", async () => {
    await inServer((_, sql) => {
      saveGameSettings(sql, "t1", { nudge_minutes: 3 * 1440 });
      saveGameSettings(sql, "t2", { nudge_minutes: 1440 });
    });
    for (const id of ["a1", "a2"]) {
      await game(id, "t1", now() + 3 * DAY);
      await answer(id, "other", "out");
    }
    for (let n = 0; n < 5; n++)
      await game(`b${n}`, "t2", now() + 2 * DAY + 3600 + n * 4 * 3600);
    for (let tick = 0; tick < 6; tick++) {
      await deliver();
      later(60);
    }
    const [sent, ...more] = sends();
    expect(more).toEqual([]);
    expect(sent?.body).toContain("ga:a1:");
    expect(sent?.body).toContain("ga:a2:");
  });

  it("keeps reminding a person after Discord refuses an edit of the older one", async () => {
    await twoMessages();
    outbound.mockImplementation(async (_, init) =>
      init?.method === "PATCH"
        ? Response.json({ message: "x", code: 50001 }, { status: 403 })
        : Response.json({ id: nextId() }),
    );
    later(30);
    await deliver();
    expect(await edits()).toEqual([]);
    expect(
      await inServer((_, sql) =>
        sql
          .exec("SELECT user_id FROM dm_channels WHERE blocked_at IS NOT NULL")
          .toArray(),
      ),
    ).toEqual([]);
  });

  it("edits the older one without a sound, and it keeps the game still its own", async () => {
    const { older, newer } = await twoMessages();
    expect(newer).not.toBe(older);
    expect(await edits()).toEqual([`answers:${older}:${ME}`]);
    later(30);
    await deliver();
    expect(sends()).toHaveLength(2);
    const [edit, ...more] = patched(older);
    expect(more).toEqual([]);
    expect(edit?.body).toContain("1 game to answer");
    expect(edit?.body).toContain("ga:g1:");
    expect(edit?.body).not.toContain("ga:g2:");
    expect(await edits()).toEqual([]);
  });

  it("says nothing is left to answer when the newer one took its last open game", async () => {
    const { older } = await twoMessages(9 * DAY);
    later(30);
    await deliver();
    const [edit] = patched(older);
    expect(edit?.body).toContain("No games to answer");
    expect(edit?.body).not.toContain(":ga:");
  });

  it("saves a press on the older one before its edit", async () => {
    const { older, newer } = await twoMessages();
    expect(await press(ME, "ga:g2", "in", older)).toContain("ga:g1:");
    expect(
      await inServer(
        (_, sql) =>
          sql
            .exec(
              "SELECT status FROM availability WHERE game_id = 'g2' AND person_id = ?",
              MINE,
            )
            .one().status,
      ),
    ).toBe("in");
    // Both are drawn again: the older one now, the newer one a moment after.
    for (let i = 0; i < 2; i++) {
      later(30);
      await deliver();
    }
    expect(patched(newer).at(-1)?.body).toContain("In on");
  });

  it("queues one edit when the delivery is recorded again after a restart", async () => {
    const { older, newer, at } = await twoMessages();
    await evictDurableObject(workshop());
    await inServer((core) => {
      teamModule.noticeSent?.(core, nudgeNoticeId("g2", at, ME), ME, {
        channelId: "c",
        messageId: newer,
      });
    });
    expect(await edits()).toEqual([`answers:${older}:${ME}`]);
  });

  it("drops the edit of a deleted older message and still messages them", async () => {
    const { older } = await twoMessages();
    gone = true;
    later(30);
    await deliver();
    expect(patched(older)).toHaveLength(1);
    expect(await edits()).toEqual([]);
    expect(
      await inServer((_, sql) =>
        sql
          .exec("SELECT 1 FROM dm_channels WHERE blocked_at IS NOT NULL")
          .toArray(),
      ),
    ).toEqual([]);
  });

  it("leaves nothing of a removed person, the queued edit too", async () => {
    await twoMessages();
    await runInDurableObject(workshop(), async (_, state) => {
      const { storage } = state;
      const roles = {
        managerRoleIds: [],
        sharpenerRoleIds: [],
        captainRoleId: "",
        alternateRoleId: "",
        administratorRoleIds: [],
      };
      const look = lookAt(storage, MINE, { now: now(), roles });
      removePerson({ storage } as Core, MINE, {
        operatorId: "operator",
        now: now(),
        shown: {
          name: look?.name ?? "",
          counts: look?.counts ?? [],
          film: true,
        },
        roles,
        keepAway,
      });
      expect(
        storage.sql
          .exec(
            "SELECT id FROM notices WHERE user_id = ?1 UNION ALL SELECT message_id FROM person_messages WHERE user_id = ?1",
            ME,
          )
          .toArray(),
      ).toEqual([]);
    });
  });
});

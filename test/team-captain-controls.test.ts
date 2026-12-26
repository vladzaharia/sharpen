import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WRITE_REFUSAL } from "../src/copy";
import type { Core } from "../src/core/module";
import { textEmoji } from "../src/emojis";
import { type Answerer, answer } from "../src/team/availability";
import { benchMessage } from "../src/team/captain-ticket";
import { type CardGame, GAME_SQL } from "../src/team/card";
import { dutyDmAction, dutyMessage } from "../src/team/dm-messages";
import { gameDuties, saveDutiesOn, setDuty } from "../src/team/duties";
import { dutyVersion } from "../src/team/duties-discord";
import { teamModule } from "../src/team/module";
import { gameTicket } from "../src/team/posts";
import { saveGameSettings } from "../src/team/settings";
import { channelId, guildId, interaction, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const DAY = 86400;
const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const nowSeconds = () => Math.floor(Date.now() / 1000);
const text = (response: unknown) => JSON.stringify(response);
const account = (n: number) => `1000000000000002${String(n).padStart(2, "0")}`;
const captain = {
  user: { id: userId, username: "Skater" },
  roles: [teamRole, captainRole],
  permissions: "0",
};
const memberOf = (n: number) => ({
  user: { id: account(n), username: `P${n}` },
  roles: [teamRole],
  permissions: "0",
});
const as = (personId: string): Answerer => ({
  personId,
  rank: () => (personId === "cap" ? "captain" : "player"),
  onTeam: () => true,
});

/** The reply that waits for its picture. */
const waiting = () =>
  inServer(
    (sql) =>
      sql
        .exec<{ response: string }>(
          "SELECT response FROM replies ORDER BY rowid DESC LIMIT 1",
        )
        .toArray()[0]?.response ?? "",
  );
const inServer = <T>(run: (sql: SqlStorage, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );

/** Blue Team, a Captain and `count` players named Kim, Bo, ... p1 to pN, one game tomorrow. */
async function seed(count: number, names: string[] = []) {
  await inServer((sql) => {
    sql.exec("INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team')");
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      teamRole,
    );
    sql.exec("INSERT INTO people (id, name) VALUES ('cap', 'Skipper')");
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, 'cap', ?)",
      userId,
      JSON.stringify([teamRole, captainRole]),
    );
    for (let n = 1; n <= count; n++) {
      sql.exec(
        "INSERT INTO people (id, name) VALUES (?, ?)",
        `p${n}`,
        names[n - 1] ?? `Player ${n}`,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        account(n),
        `p${n}`,
        JSON.stringify([teamRole]),
      );
    }
    const at = nowSeconds() + DAY;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      at,
      at + 3600,
    );
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
  });
}

const sayIn = (sql: SqlStorage, n: number) =>
  answer(sql, as(`p${n}`), nowSeconds(), { gameId: "g1", status: "in" });
const click = (
  customId: string,
  who: ReturnType<typeof memberOf> | typeof captain = captain,
  values?: string[],
) =>
  workshop().handle(
    interaction({
      member: who,
      channel_id: channelId,
      type: 3,
      message: { id: "100000000000000050", flags: 64 },
      data: { custom_id: customId, ...(values ? { values } : {}) },
    }),
  );
const open = (personId: string) =>
  click("tm:game:g1:seat", captain, [`p:${personId}`]);
/** A seat button's id as the panel builds it: the person and the answer's version. */
const seatButton = (action: string, personId: string) =>
  inServer((sql) => {
    const { version } = sql
      .exec<{ version: number }>(
        "SELECT version FROM availability WHERE game_id = 'g1' AND person_id = ?",
        personId,
      )
      .one();
    return `tm:game:g1:${action}:${personId}.${version}`;
  });
const card = () =>
  inServer((sql, core) => {
    const game = sql
      .exec<CardGame>(`${GAME_SQL} WHERE games.id = 'g1'`)
      .toArray()[0] as CardGame;
    return text(gameTicket(core, game, nowSeconds()));
  });
const duties = (sql: SqlStorage) =>
  gameDuties(sql, "g1").map((row) => `${row.duty}:${row.personId}`);
const captainWho = as("cap");
/** The Captain's thread, where the duties stand. */
const bench = () =>
  inServer((sql, core) =>
    text(
      benchMessage(
        core,
        sql
          .exec<CardGame>(`${GAME_SQL} WHERE games.id = 'g1'`)
          .toArray()[0] as CardGame,
      ),
    ),
  );
const dutyNotices = (sql: SqlStorage) =>
  sql
    .exec<{ id: string }>(
      "SELECT id FROM notices WHERE id LIKE 'game:g1:duty:%' ORDER BY id",
    )
    .toArray()
    .map((row) => row.id);

describe("captain controls", () => {
  it("shows a player's name as plain text", async () => {
    await seed(1, ["[Kim](https://example.com)"]);
    await inServer((sql) => sayIn(sql, 1));
    const panel = text(await open("p1"));
    expect(panel).not.toContain("[Kim](https://example.com)");
    expect(panel).toContain("Kim");
  });

  it("Move in at 15 of 15 warns 16 of 15", async () => {
    await seed(16);
    await inServer((sql) => {
      saveGameSettings(sql, "t1", { max_skaters: 15 });
      for (let n = 1; n <= 16; n++) sayIn(sql, n);
    });
    expect(await card()).toContain("15 in");
    const panel = text(await open("p16"));
    expect(panel).toContain("Move in");
    const asked = text(await click(await seatButton("move-in", "p16")));
    expect(asked).toContain("That makes 16 skaters of 15");
    expect(asked).toContain("Move in anyway");
    expect(await card()).toContain("15 in");
    await click(await seatButton("move-in-yes", "p16"));
    expect(await card()).toContain("16 in");
  });

  it("opening player A, then B, then pressing on A's panel still applies; a real change is told", async () => {
    await seed(3);
    await inServer((sql) => {
      saveGameSettings(sql, "t1", { max_skaters: 2 });
      for (let n = 1; n <= 3; n++) sayIn(sql, n);
      sql.exec(
        "UPDATE availability SET wait_seq = NULL WHERE game_id = 'g1' AND person_id = 'p3'",
      );
    });
    await open("p1");
    await open("p2");
    const moved = text(await click(await seatButton("to-waitlist", "p1")));
    expect(moved).toContain("Moved to the waitlist");
    expect(moved).not.toContain("Answers changed");
    // A panel shown before the answer changed is told, never applied.
    const stale = await seatButton("move-in", "p1");
    await inServer((sql) =>
      sql.exec(
        "UPDATE availability SET version = version + 1 WHERE game_id = 'g1' AND person_id = 'p1'",
      ),
    );
    expect(text(await click(stale))).toContain("Answers changed");
  });

  it("To waitlist hidden at or under the maximum", async () => {
    await seed(3);
    await inServer((sql) => {
      saveGameSettings(sql, "t1", { max_skaters: 2 });
      for (let n = 1; n <= 3; n++) sayIn(sql, n);
    });
    expect(text(await open("p1"))).not.toContain("To waitlist");
    await inServer((sql) => {
      saveGameSettings(sql, "t1", { max_skaters: null });
      saveGameSettings(sql, "t1", { max_skaters: 3 });
    });
    expect(text(await open("p1"))).not.toContain("To waitlist");
    await inServer((sql) => {
      saveGameSettings(sql, "t1", { max_skaters: 2 });
      sql.exec(
        "UPDATE availability SET wait_seq = NULL WHERE game_id = 'g1' AND person_id = 'p3'",
      );
    });
    expect(text(await open("p1"))).toContain("To waitlist");
    await click(await seatButton("to-waitlist", "p1"));
    await inServer((sql) => {
      const row = sql
        .exec<{ wait_seq: number | null }>(
          "SELECT wait_seq FROM availability WHERE person_id = 'p1'",
        )
        .one();
      expect(row.wait_seq).not.toBeNull();
    });
  });

  it("a player cannot Move in or Set duty", async () => {
    await seed(3);
    await inServer((sql) => {
      saveGameSettings(sql, "t1", { max_skaters: 2 });
      saveDutiesOn(sql, "t1", ["pucks"]);
      for (let n = 1; n <= 3; n++) sayIn(sql, n);
    });
    const moved = await click("tm:game:g1:move-in:p3", memberOf(1));
    expect(text(moved)).toContain(WRITE_REFUSAL.replace(/\.$/, ""));
    const set = await click("tm:game:g1:set-duty:pucks", memberOf(1), ["p2.0"]);
    expect(text(set)).toContain(WRITE_REFUSAL.replace(/\.$/, ""));
    await inServer((sql) => {
      expect(duties(sql)).toEqual(["pucks:null"]);
      expect(
        sql
          .exec<{ wait_seq: number | null }>(
            "SELECT wait_seq FROM availability WHERE person_id = 'p3'",
          )
          .one().wait_seq,
      ).not.toBeNull();
    });
  });

  it("the Captain's thread names each duty's holder and matches gameDuties", async () => {
    await seed(3, ["Kim", "Bo", "Ann"]);
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["pucks", "water"]);
      for (let n = 1; n <= 3; n++) sayIn(sql, n);
      setDuty(sql, captainWho, "g1", "pucks", "p1", nowSeconds());
      setDuty(sql, captainWho, "g1", "water", "p2", nowSeconds());
    });
    const shown = await bench();
    expect(shown).toContain(`${textEmoji("duty_pucks")} **Pucks:** Kim`);
    expect(shown).toContain(`${textEmoji("duty_water")} **Water:** Bo`);
    await inServer((sql) =>
      expect(duties(sql)).toEqual(["pucks:p1", "water:p2"]),
    );
  });

  it("Can't do it by someone who does not hold the duty is refused", async () => {
    await seed(3);
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["pucks"]);
      for (let n = 1; n <= 3; n++) sayIn(sql, n);
      setDuty(sql, captainWho, "g1", "pucks", "p1", nowSeconds());
    });
    const v = await inServer((sql) => dutyVersion(sql, "g1", "pucks"));
    const refused = await click(
      `tm:game:g1:cant-do-it:pucks.${v}`,
      memberOf(2),
    );
    expect(text(refused)).toContain("You don't have pucks duty");
    await inServer((sql) => expect(duties(sql)).toEqual(["pucks:p1"]));
  });

  it("Can't do it from the game card edits the card in place, first tap and second", async () => {
    await seed(3);
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["pucks"]);
      for (let n = 1; n <= 3; n++) sayIn(sql, n);
      setDuty(sql, captainWho, "g1", "pucks", "p1", nowSeconds());
    });
    const v = await inServer((sql) => dutyVersion(sql, "g1", "pucks"));
    const id = `tm:game:g1:cant-do-it:pucks.${v}`;
    const first = await click(id, memberOf(1));
    expect((first as unknown as { type: number }).type).toBe(7);
    expect(text(first)).toContain("duty handed on");
    expect(JSON.stringify(first)).not.toContain("cant-do-it");
    const second = await click(id, memberOf(1));
    expect((second as unknown as { type: number }).type).toBe(7);
    expect(text(second)).toContain("duty handed on");
    expect(JSON.stringify(second)).not.toContain("cant-do-it");
    await inServer((sql) => expect(duties(sql)).not.toContain("pucks:p1"));
  });

  it("Set duty and Can't do it race: one wins and one handover DM is queued", async () => {
    await seed(3);
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["pucks"]);
      for (let n = 1; n <= 3; n++) sayIn(sql, n);
      for (const n of [2, 3])
        sql.exec(
          "INSERT INTO duty_optins (team_id, person_id, duty, at) VALUES ('t1', ?, 'pucks', 0)",
          `p${n}`,
        );
      setDuty(sql, captainWho, "g1", "pucks", "p1", nowSeconds());
    });
    const v = await inServer((sql) => dutyVersion(sql, "g1", "pucks"));
    await Promise.all([
      click("tm:game:g1:set-duty:pucks", captain, [`p2.${v}`]),
      click(`tm:game:g1:cant-do-it:pucks.${v}`, memberOf(1)),
    ]);
    await inServer((sql) => {
      const notices = dutyNotices(sql);
      expect(
        notices.filter((id) => id.includes(`:pucks:${v + 1}:`)),
      ).toHaveLength(1);
      expect(
        notices.filter((id) => id.includes(`:pucks:${v + 2}:`)),
      ).toHaveLength(0);
      expect(duties(sql)[0]).not.toBe("pucks:p1");
    });
  });
  it("a player is refused on every Captain control with a private Components V2 message", async () => {
    await seed(3);
    await inServer((sql) => {
      saveGameSettings(sql, "t1", { max_skaters: 2 });
      saveDutiesOn(sql, "t1", ["pucks"]);
      for (let n = 1; n <= 3; n++) sayIn(sql, n);
    });
    const controls: [string, string[] | undefined][] = [
      ["tm:game:g1:seat", ["p:p3"]],
      ["tm:game:g1:move-in:p3", undefined],
      ["tm:game:g1:move-in-yes:p3", undefined],
      ["tm:game:g1:to-waitlist:p1", undefined],
      ["tm:game:g1:move-up:p3", undefined],
      ["tm:game:g1:move-down:p3", undefined],
      ["tm:game:g1:set-duty:pucks", ["p2.0"]],
    ];
    for (const [id, values] of controls) {
      const refused = (await click(id, memberOf(1), values)) as unknown as {
        data: { flags: number };
      };
      expect(text(refused), id).toContain(WRITE_REFUSAL.replace(/\.$/, ""));
      expect(refused.data.flags & 64, id).toBe(64);
      expect(refused.data.flags & 32768, id).toBe(32768);
    }
  });

  it("Set duty can leave a duty open, and lists only players who hold a seat", async () => {
    await seed(3, ["Kim", "Bo", "Ann"]);
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["pucks"]);
      sayIn(sql, 1);
      sayIn(sql, 2);
      answer(sql, as("p3"), nowSeconds(), { gameId: "g1", status: "out" });
      setDuty(sql, captainWho, "g1", "pucks", "p1", nowSeconds());
    });
    await click("tm:game:g1:seat", captain, ["d:pucks"]);
    const picker = await waiting();
    expect(picker).toContain("Kim");
    expect(picker).toContain("Bo");
    expect(picker).not.toContain("Ann");
    expect(picker).toContain("Open");
    const v = await inServer((sql) => dutyVersion(sql, "g1", "pucks"));
    await click("tm:game:g1:set-duty:pucks", captain, [`open.${v}`]);
    await inServer((sql) => expect(duties(sql)).toEqual(["pucks:null"]));
    expect(await card()).not.toContain("Pucks");
    await click("tm:game:g1:set-duty:pucks", captain, [`p2.${v}`]);
    const stale = await waiting();
    expect(stale).toContain("Duty changed");
    await inServer((sql) => expect(duties(sql)).toEqual(["pucks:null"]));
  });

  it("the Captain's thread shows a duty only while it is on", async () => {
    await seed(2, ["Kim", "Bo"]);
    await inServer((sql) => {
      saveDutiesOn(sql, "t1", ["pucks"]);
      sayIn(sql, 1);
      sayIn(sql, 2);
    });
    expect(await bench()).toContain("**Pucks:** open");
    await inServer((sql) =>
      setDuty(sql, captainWho, "g1", "pucks", "p1", nowSeconds()),
    );
    expect(await bench()).toContain("**Pucks:** Kim");
    await inServer((sql) => saveDutiesOn(sql, "t1", []));
    expect(await bench()).not.toContain("Pucks");
  });

  describe("Can't do it in the handover DM", () => {
    const tap = (account_: string, id?: string) => {
      outbound.mockImplementation(async () =>
        Response.json({ roles: [teamRole], user: { id: account_ } }),
      );
      return workshop().handleDm({
        ...interaction({
          ...(id ? { id } : {}),
          type: 3,
          data: {
            custom_id: `tm:dm:${guildId}:du:g1:${dutyDmAction("pucks")}`,
          },
          message: { flags: 64 } as never,
        }),
        guild_id: undefined,
        member: undefined,
        user: { id: account_, username: "P" },
      } as never);
    };
    const holdPucks = () =>
      inServer((sql) => {
        saveDutiesOn(sql, "t1", ["pucks"]);
        for (let n = 1; n <= 3; n++) sayIn(sql, n);
        sql.exec(
          "INSERT INTO duty_optins (team_id, person_id, duty, at) VALUES ('t1', 'p2', 'pucks', 0)",
        );
        setDuty(sql, captainWho, "g1", "pucks", "p1", nowSeconds());
      });

    it("the DM carries the button and no emoji for the duty", async () => {
      await seed(3);
      const shown = await inServer((sql) =>
        text(
          dutyMessage(
            sql
              .exec<never>(`${GAME_SQL} WHERE games.id = 'g1'`)
              .toArray()[0] as never,
            guildId,
            "pucks",
          ),
        ),
      );
      expect(shown).toContain("Can't do it");
      expect(shown).toContain("pucks are on you");
      expect(shown).toContain(`tm:dm:${guildId}:du:g1:cant-pucks`);
      expect(shown).toContain(`${textEmoji("duty_pucks")} **`);
    });

    it("the first tap hands the duty on and edits the DM; a redelivery and a later tap change nothing", async () => {
      await seed(3);
      await holdPucks();
      const first = (await tap(
        account(1),
        "100000000000009001",
      )) as unknown as {
        type: number;
      };
      expect(first.type).toBe(7);
      expect(text(first)).toContain("Pucks duty handed on");
      expect(text(first)).not.toContain("cant-pucks");
      const after = await inServer((sql) => ({
        duties: duties(sql),
        notices: dutyNotices(sql),
      }));
      expect(after.duties).toEqual(["pucks:p2"]);
      await tap(account(1), "100000000000009001");
      const later = await tap(account(1), "100000000000009002");
      expect((later as unknown as { type: number }).type).toBe(7);
      expect(text(later)).toContain("Pucks duty is no longer yours");
      await inServer((sql) => {
        expect(duties(sql)).toEqual(after.duties);
        expect(dutyNotices(sql)).toEqual(after.notices);
      });
    });

    it("a tap after the game started edits to that and keeps the holder", async () => {
      await seed(3);
      await holdPucks();
      await inServer((sql) =>
        sql.exec("UPDATE games SET starts_at = ? WHERE id = 'g1'", 1),
      );
      const late = await tap(account(1));
      expect((late as unknown as { type: number }).type).toBe(7);
      expect(text(late)).toContain("This game has started");
      await inServer((sql) => expect(duties(sql)).toEqual(["pucks:p1"]));
    });
  });
});

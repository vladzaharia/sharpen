/** Handing over: who hears, who may, and every way it ends. */

import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { enqueueNotice } from "../src/core/delivery";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { press, sentence } from "../src/discord/parts";
import { forgetHandoversOf } from "../src/team/captain/handover";
import {
  forgetOldHandovers,
  forgetPersonHandovers,
  told,
} from "../src/team/captain/handover-store";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { guildId, namespace, workshop } from "./helpers";
import { fogHawks } from "./scenes/03-captain-answers";
import { DAYS, hand, hid, rows } from "./scenes/03-captain-handover";
import { Bench, clock } from "./scenes/bench";
import { club, PEOPLE, type Person, TEAM } from "./scenes/club";

const seeded = async () => {
  const bench = new Bench();
  await bench.hold();
  await club("2026-12-21T18:20", fogHawks)(bench);
  return bench;
};

/** Handed over, with the Captains' alerts going as direct messages. */
const handedOver = async (when: string) => {
  const b = await seeded();
  await b.inServer((core, sql) => {
    // As with real people, an id is no part of a name.
    sql.exec("UPDATE people SET name = 'Zed Kappa' WHERE id = 'Dolo'");
    sql.exec("UPDATE people SET name = 'Bo Lind' WHERE id = 'Mendoza'");
    core.storage.kv.put(`ca-thread-state:${TEAM}`, {
      note: "permission",
      at: Math.floor(Date.now() / 1000) + 90 * 86_400,
    });
  });
  await hand(b);
  await b.alarm(4);
  b.at(when);
  return b;
};
const suspend = (b: Bench, person: Person) =>
  b.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, note, entered_by, created_at) VALUES ('x1', ?, ?, 'entered', 'active', '2026-12-01', 2, '', 'Moreau', 0)",
      person,
      TEAM,
    );
  });
/** Which of the two read this after `from`. */
const readers = (b: Bench, from: number, what: string) =>
  (["Hollander", "Dolo"] as const).filter((who) =>
    b.out
      .slice(from)
      .some(
        (x) => x.reader === who && JSON.stringify(x.message).includes(what),
      ),
  );
const waiting = (b: Bench) =>
  b.inServer(
    (_, sql) =>
      sql.exec("SELECT id FROM notices WHERE id LIKE 'ca%:%'").toArray().length,
  );

/** Which of the two a team message goes to. */
const hears = (b: Bench, when: string, about: Person[] = []) =>
  b.inServer((_, sql) => {
    const seat = (who: Person) =>
      sql
        .exec<{ personId: string; discordId: string }>(
          "SELECT person_id AS personId, discord_id AS discordId FROM profiles WHERE discord_id = ?",
          PEOPLE[who].id,
        )
        .one();
    const seats = [seat("Hollander"), seat("Dolo")];
    return told(
      sql,
      TEAM,
      seats,
      clock(when),
      about.map((who) => seat(who).personId),
    ).map((one) =>
      one.discordId === PEOPLE.Hollander.id ? "Hollander" : "Dolo",
    );
  });

const WHILE = "2026-12-23T12:00";
const toDolo = (b: Bench) =>
  new Set(b.out.filter((x) => x.reader === "Dolo").map((x) => x.id)).size;
/** Everything a person has been sent or shown so far. */
const read = (b: Bench, who: Person) =>
  JSON.stringify(b.out.filter((x) => x.reader === who).map((x) => x.message));
const last = (b: Bench, who: Person) =>
  JSON.stringify(b.out.filter((x) => x.reader === who).at(-1)?.message ?? "");

describe("handing over", () => {
  it("tells the other one for the days, the last day included, and both before and after", async () => {
    const b = await seeded();
    await hand(b);
    await b.alarm(4);
    expect(read(b, "Dolo")).toContain("the team is yours");
    expect(await hears(b, "2026-12-21T23:00")).toEqual(["Hollander", "Dolo"]);
    expect(await hears(b, WHILE)).toEqual(["Dolo"]);
    expect(await hears(b, "2026-12-28T23:59")).toEqual(["Dolo"]);
    expect(await hears(b, "2026-12-29T00:00")).toEqual(["Hollander", "Dolo"]);
    b.at("2026-12-28T18:00");
    await b.alarm(4);
    expect(read(b, "Hollander")).toContain("welcome back");
  });

  it("never leaves nobody to hear", async () => {
    const b = await seeded();
    await hand(b);
    // Dolo's own seat, own drop, a closed direct message.
    expect(await hears(b, WHILE, ["Dolo"])).toEqual(["Hollander", "Dolo"]);
    await b.inServer((_, sql) =>
      sql.exec(
        "INSERT OR REPLACE INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
        PEOPLE.Dolo.id,
      ),
    );
    expect(await hears(b, WHILE)).toEqual(["Hollander", "Dolo"]);
  });

  it("tells both when they hand over to each other", async () => {
    const b = await seeded();
    await hand(b);
    await hand(b, DAYS, "Dolo");
    expect(await rows(b)).toHaveLength(2);
    expect(await hears(b, WHILE)).toEqual(["Hollander", "Dolo"]);
  });

  it("takes a no and a yes at once, and only from the one asked", async () => {
    const b = await seeded();
    await hand(b);
    await b.alarm(4);
    const [row] = await rows(b);
    const id = row?.id ?? "";
    await b.pressDirect(hid(id, "handover-cant"), "Moreau");
    await b.pressDirect(hid(id, "handover-cant"), "Hollander");
    expect(await hears(b, WHILE)).toEqual(["Dolo"]);
    await b.pressDirect(hid(id, "handover-cant"), "Dolo");
    expect(await hears(b, WHILE)).toEqual(["Hollander", "Dolo"]);
    await b.alarm(4);
    expect(read(b, "Hollander")).toContain("It is still yours");
    await b.pressDirect(hid(id, "handover-undo"), "Dolo");
    expect(await hears(b, WHILE)).toEqual(["Dolo"]);
  });

  it("rings the other one once for the same days, and three times a day at most", async () => {
    const b = await seeded();
    const again = async (back: string) => {
      const [row] = await rows(b);
      if (row) await b.pressDirect(hid(row.id, "handover-back"), "Hollander");
      await hand(b, { from: DAYS.from, back });
      await b.alarm(4);
    };
    await again(DAYS.back);
    const rung = toDolo(b);
    await again(DAYS.back);
    expect((await rows(b))[0]?.rang).toBe(1);
    expect(toDolo(b)).toBe(rung);
    for (const back of ["2026-12-29", "2026-12-30", "2026-12-31"])
      await again(back);
    expect((await rows(b))[0]?.rang).toBe(3);
  });

  it("refuses a day that has passed and more than sixty days", async () => {
    const b = await seeded();
    await b.pressDirect(hid(TEAM, "handover-typed"), "Hollander");
    await b.submit({ from: "2026-12-22", back: "2027-02-20" }, "Hollander");
    expect(last(b, "Hollander")).toContain("60 days at most");
    await b.pressDirect(hid(TEAM, "handover-typed"), "Hollander");
    await b.submit({ from: "2026-12-20", back: "2026-12-22" }, "Hollander");
    expect(last(b, "Hollander")).toContain("That day has passed");
    expect(await rows(b)).toHaveLength(0);
  });

  it("ends when a seat is taken away, also before the wake has run", async () => {
    const b = await seeded();
    await hand(b);
    const { roles } = PEOPLE.Dolo;
    PEOPLE.Dolo.roles = [];
    try {
      await b.pressDirect(hid(TEAM, "handover"), "Dolo");
      await b.alarm(4);
      expect((await rows(b))[0]?.ended).toBe("seat");
    } finally {
      PEOPLE.Dolo.roles = roles;
    }
  });

  it("still ends by itself after a restart", async () => {
    const b = await seeded();
    await hand(b);
    await b.alarm(4);
    await evictDurableObject(workshop());
    b.at("2026-12-28T18:00");
    await b.alarm(4);
    expect(read(b, "Hollander")).toContain("welcome back");
  });

  it("forgets a person both ways, and old rows after thirty days", async () => {
    const b = await seeded();
    await hand(b);
    const [row] = await rows(b);
    const again = await b.inServer((_, sql) =>
      forgetPersonHandovers(sql, row?.to_person ?? "", clock(WHILE)).map(
        (one) => one.from_person,
      ),
    );
    expect(again).toEqual([row?.from_person]);
    expect(await rows(b)).toHaveLength(0);
    await hand(b);
    await b.inServer((_, sql) =>
      forgetOldHandovers(sql, clock("2027-01-28T12:00")),
    );
    expect(await rows(b)).toHaveLength(0);
  });

  it("is installed on a server that stands at the step before", () =>
    runInDurableObject(
      namespace().getByName(`${guildId}-steps`),
      (_, { storage }) => {
        const step = TEAM_SCHEMA_MIGRATIONS.findIndex(
          (one) => one.name === "team-0098-captain-handover",
        );
        expect(step).toBeGreaterThan(0);
        runMigrations(storage, CORE_MIGRATIONS, "core");
        runMigrations(storage, TEAM_SCHEMA_MIGRATIONS.slice(0, step), "team");
        runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
        expect(
          storage.sql.exec("SELECT COUNT(*) AS n FROM captain_handovers").one(),
        ).toEqual({ n: 0 });
      },
    ));
});

describe("who hears while the team is handed over", () => {
  // The renamed people read as title case to the message rules.
  beforeEach(({ task }) => {
    Object.assign(task.meta, { typedNames: true });
  });

  it("tells the Captain of the other one's own suspension", async () => {
    const b = await handedOver("2026-12-22T12:00");
    const from = b.out.length;
    await suspend(b, "Dolo");
    await b.alarm(4);
    expect(readers(b, from, "Zed Kappa is suspended")).toContain("Hollander");
  });

  it.each([
    ["at once", "2026-12-22T12:00", "2026-12-22T12:05"],
    ["in the morning", "2026-12-22T23:30", "2026-12-23T12:00"],
  ])(
    "tells only the other one of anyone else's, %s",
    async (_, raised, sent) => {
      const b = await handedOver(raised);
      const from = b.out.length;
      await suspend(b, "Mendoza");
      await b.alarm(4);
      b.at(sent);
      await b.alarm(4);
      expect(readers(b, from, "Bo Lind is suspended")).toEqual(["Dolo"]);
      expect(await waiting(b)).toBe(0);
    },
  );

  it.each([
    [
      "lost the seat",
      "UPDATE profiles SET roles = '[]' WHERE person_id = 'Dolo'",
    ],
    [
      "closed direct messages",
      `INSERT INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES ('${PEOPLE.Dolo.id}', NULL, 1, 1) ON CONFLICT(user_id) DO UPDATE SET blocked_at = 1`,
    ],
  ])(
    "tells the Captain in the morning when the other one has %s",
    async (_, gone) => {
      const b = await handedOver("2026-12-22T23:30");
      const from = b.out.length;
      await suspend(b, "Mendoza");
      await b.alarm(2);
      await b.inServer((_, sql) => {
        sql.exec(gone);
      });
      b.at("2026-12-23T12:00");
      await b.alarm(4);
      expect(readers(b, from, "Bo Lind is suspended")).toEqual(["Hollander"]);
    },
  );

  it("tells the Captain that a no was taken back", async () => {
    const b = await handedOver("2026-12-22T12:00");
    const [row] = await rows(b);
    await b.pressDirect(hid(row?.id ?? "", "handover-cant"), "Dolo");
    await b.alarm(4);
    const from = b.out.length;
    await b.pressDirect(hid(row?.id ?? "", "handover-undo"), "Dolo");
    await b.alarm(4);
    expect(readers(b, from, "has the team from")).toContain("Hollander");
  });

  it("saves nothing when nobody would be told", async () => {
    const b = await handedOver("2026-12-21T19:00");
    const [row] = await rows(b);
    await b.pressDirect(hid(row?.id ?? "", "handover-back"), "Hollander");
    await b.inServer((_, sql) => {
      sql.exec(
        "UPDATE captain_handovers SET rang = 3, rang_day = '2026-12-21', message_id = NULL",
      );
    });
    const before = await rows(b);
    await hand(b, { ...DAYS, back: "2026-12-30" });
    expect(last(b, "Hollander")).toContain("Try again tomorrow");
    expect(await rows(b)).toEqual(before);
  });

  it("tells the Captain that they hear first again when the other one is forgotten", async () => {
    const b = await handedOver("2026-12-22T12:00");
    const from = b.out.length;
    await b.inServer((core) => {
      forgetHandoversOf(core, "Dolo");
    });
    await b.alarm(4);
    expect(readers(b, from, "hear first again")).toEqual(["Hollander"]);
  });
});

/** The Captain's week list, or a ticket deleted twice, as the copies that went out. */
describe("what is queued for the Captain while the team is handed over", () => {
  const closed = (b: Bench) =>
    b.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1) ON CONFLICT(user_id) DO UPDATE SET blocked_at = 1",
        PEOPLE.Dolo.id,
      );
    });
  const unseat = (b: Bench) =>
    b.inServer((_, sql) => {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = 'Dolo'");
    });
  /** Who was sent the Captain's copies of a list, or of the second delete, queued now. */
  const sentTo = async (
    b: Bench,
    what: "list" | "gone",
    lost: typeof closed,
  ) => {
    const from = b.out.length;
    await b.inServer((core, sql) => {
      const game = sql
        .exec<{ id: string }>(
          "SELECT id FROM games WHERE team_id = ? AND status = 'scheduled' ORDER BY starts_at DESC",
          TEAM,
        )
        .toArray()[0];
      for (const who of ["Hollander", "Dolo"] as const) {
        const discordId = PEOPLE[who].id;
        enqueueNotice(core.storage, {
          id:
            what === "gone"
              ? `game:${game?.id}:gone:1:${discordId}`
              : `ca-test-${who}`,
          userId: discordId,
          ring: "captain.gone",
          module: "team",
          at: Date.now(),
          startsAt: null,
          message: sentence({
            say: "Deleted twice",
            buttons: [
              press("open", "https://sharpen.here/", { label: "Open Sharpen" }),
            ],
          }),
        });
      }
    });
    await lost(b);
    await b.alarm(6);
    return readers(b, from, "Deleted twice");
  };

  const away = async () => {
    const b = await seeded();
    await hand(b);
    await b.alarm(4);
    b.at(WHILE);
    return b;
  };
  it("sends a second delete to the one who has the team", async () => {
    const b = await away();
    expect(await sentTo(b, "gone", async () => undefined)).toEqual(["Dolo"]);
  });
  it("sends it to the Captain when the other one lost the seat overnight", async () => {
    const b = await away();
    expect(await sentTo(b, "gone", unseat)).toEqual(["Hollander"]);
  });
  it("sends it to the Captain when the other one's direct messages are closed", async () => {
    const b = await away();
    expect(await sentTo(b, "gone", closed)).toContain("Hollander");
  });
  /** Who was sent a list of the Captain's. */
  const listed = async (lost: typeof closed) => {
    const b = await seeded();
    await hand(b);
    await b.alarm(4);
    b.at("2026-12-22T00:00");
    await lost(b);
    for (const hour of ["08", "09", "12", "13", "17", "18"]) {
      b.at(`2026-12-22T${hour}:05`);
      await b.alarm(6);
    }
    return b.inServer((_, sql) =>
      sql
        .exec<{ who: string }>(
          "SELECT DISTINCT person_id AS who FROM captain_lists WHERE message_id IS NOT NULL AND kind IN ('week', 'today', 'new') AND day >= '2026-12-22'",
        )
        .toArray()
        .map((row) => row.who),
    );
  };
  it("sends the Captain's list only to the one who has the team", async () => {
    expect(await listed(async () => undefined)).toEqual(["Dolo"]);
  });
  it("sends it to the Captain when the other one lost the seat overnight", async () => {
    expect(await listed(unseat)).toEqual(["Hollander"]);
  });
  it("sends it to the Captain when the other one's direct messages are closed", async () => {
    expect(await listed(closed)).toContain("Hollander");
  });
});

import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Actor } from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import { changeAnnouncement } from "../src/team/announcements";
import { evidence } from "../src/team/coaching/evidence";
import { applyPractice, practiceState } from "../src/team/coaching/practice";
import { printKey } from "../src/team/coaching/replay-print";
import { gameWho, type Who } from "../src/team/games";
import {
  applyMergeAction,
  joinPreview,
  linkAccount,
  MERGED_COLUMNS,
} from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { setPhone } from "../src/team/phone";
import { playersView } from "../src/team/players";
import { savePositions } from "../src/team/positions";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { myStats } from "../src/team/stats";
import { replyAsk } from "../src/team/sub-asks";
import {
  admin,
  failure,
  guildId,
  namespace,
  teamsOff,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { swapModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  const undo = [swapModule(teamModule), swapModule(stickPuckModule)];
  restore = () => {
    for (const run of undo.reverse()) run();
  };
});
afterAll(() => restore());

// Invented people and synthetic ids only.
const OTHER = "100000000000000502";
const CAPTAIN = "100000000000000503";
const MANAGER = "100000000000000504";
const MANAGER_ROLE = "200000000000000511";
const BLUE_ROLE = "200000000000000512";
const NOW = 1_800_000_000;
type Sql = SqlStorage;

const manager: Who = {
  access: { manager: true },
  actorId: MANAGER,
  rank: () => null,
};
const captain: Who = {
  access: { manager: false },
  actorId: CAPTAIN,
  rank: () => "captain",
};
const act = (sql: Sql, who: Who, payload: Record<string, unknown>) =>
  applyMergeAction({ sql, who, now: NOW }, payload);

function person(
  sql: Sql,
  id: string,
  name: string,
  number = "",
  discordId?: string,
  teamId?: string,
) {
  sql.exec(
    "INSERT INTO people (id, name, number, team_id) VALUES (?, ?, ?, ?)",
    id,
    name,
    number,
    teamId ?? null,
  );
  if (discordId)
    sql.exec(
      "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, '[]')",
      discordId,
      id,
    );
}
function game(sql: Sql, id: string) {
  sql.exec(
    "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, source, created_at, updated_at) VALUES (?, 'blue', 1, 2, 'America/Los_Angeles', '2030-01-01', '19:00', 'manual', 1, 1)",
    id,
  );
}
const answer = (sql: Sql, gameId: string, personId: string, status: string) =>
  sql.exec(
    "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES (?, ?, ?, 'web', 'test', 1, 1)",
    gameId,
    personId,
    status,
  );

/**
 * Jane's account holds "pa"; the league player "px" is the same skater without an account. Every
 * kind of row is seeded on both sides, with collisions, plus the account's sharpening data.
 */
function seed(sql: Sql) {
  for (const [id, name] of [
    ["blue", "Blue Team"],
    ["red", "Red Team"],
  ])
    sql.exec("INSERT INTO teams (id, name) VALUES (?, ?)", id, name);
  person(sql, "pa", "Jane D", "", userId);
  person(sql, "px", "Jane Doe", "17", undefined, "blue");
  person(sql, "pb", "Theo Brandt", "4", OTHER);
  person(sql, "pm", "Rae Holm", "", MANAGER);
  for (const [team, who] of [
    ["blue", "pa"],
    ["blue", "px"],
    ["red", "pa"],
  ])
    sql.exec(
      "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'test', 1)",
      team,
      who,
    );
  for (const [who, position, rank] of [
    ["pa", "C", 1],
    ["pa", "D", 2],
    ["px", "W", 1],
  ])
    sql.exec(
      "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, ?, ?, 'self', 'test', 1)",
      who,
      position,
      rank,
    );
  game(sql, "g1");
  game(sql, "g2");
  answer(sql, "g1", "pa", "in");
  answer(sql, "g1", "px", "out");
  answer(sql, "g2", "pa", "in");
  sql.exec("INSERT INTO rosters (game_id, updated_at) VALUES ('g1', 1)");
  for (const [slot, who] of [
    ["C1", "pa"],
    ["W1", "px"],
  ])
    sql.exec(
      "INSERT INTO roster_slots (game_id, slot, person_id, position, line) VALUES ('g1', ?, ?, 'C', 1)",
      slot,
      who,
    );
  for (const [who, ref] of [
    ["pa", "khl:1:900001"],
    ["px", "khl:1:900001"],
    ["pa", "khl:1:900002"],
  ])
    sql.exec(
      "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', ?, ?, 0.9, '[]', 'system', 1)",
      who,
      ref,
    );
  sql.exec(
    "INSERT INTO ca_alerts (id, team_id, kind, detail, mention, claimed_by, created_at) VALUES ('a1', 'blue', 'late-out', '{}', 0, 'pa', 1)",
  );
  sql.exec(
    "INSERT INTO team_events (id, team_id, title, starts_at, ends_at, created_by, created_at, updated_by, updated_at, version) VALUES ('ev1', 'blue', 'Skate', 10, 20, 'pa', 1, 'pa', 1, 1)",
  );
  // Event answers: the newer answer of a clash stays, whichever person gave it.
  for (const [who, eventId, status, at] of [
    ["pa", "ev1", "in", 5],
    ["px", "ev1", "out", 3],
    ["pa", "ev2", "out", 2],
    ["px", "ev2", "in", 4],
  ] as const)
    sql.exec(
      "INSERT INTO event_answers (event_id, person_id, status, set_at) VALUES (?, ?, ?, ?)",
      eventId,
      who,
      status,
      at,
    );
  sql.exec(
    "INSERT INTO review_flags (subject, flag, set_by, set_at) VALUES ('person:pa', 'non-league', 'test', 1)",
  );
  // Game day: both people have attendance for g1 (the player's stays), the account's alone for g2.
  for (const [gameId, who, status] of [
    ["g1", "pa", "late"],
    ["g1", "px", "here"],
    ["g2", "pa", "here"],
  ])
    sql.exec(
      "INSERT INTO attendance (game_id, person_id, status, source, recorded_by, recorded_at) VALUES (?, ?, ?, 'roll-call', ?, 1)",
      gameId,
      who,
      status,
      CAPTAIN,
    );
  sql.exec(
    "INSERT INTO game_awards (game_id, person_id, set_by, set_at) VALUES ('g2', 'pa', ?, 1)",
    CAPTAIN,
  );
  // Sharpening data is keyed by the account and never moves.
  sql.exec(
    "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('s1', 0, ?, 'h1')",
    userId,
  );
  sql.exec(
    "INSERT INTO events (kind, session_id, user_id, hollow_id, created_at) VALUES ('reserved', 's1', ?, 'h1', 1)",
    userId,
  );
  sql.exec(
    "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES (?, 'h1', '', 1)",
    userId,
  );
  sql.exec(
    "INSERT INTO usage_log (id, hollow_id, uses, actor_id, created_at) VALUES ('u1', 'h1', 2, ?, 1)",
    userId,
  );
  sql.exec(
    "INSERT INTO sharpen_offers (session_id, user_id, team_id, game_id, score, via, shown_at, expires_at) VALUES ('s1', ?, 'blue', 'g1', 1, 'dm', 1, 2)",
    userId,
  );
}

const SKIP = new Set([
  "_migrations",
  "mutations",
  "team_audit",
  "player_merges",
  // A queue of teams to recompute: a merge and its Unlink each mark the teams again.
  "lineup_dirty",
  // A merge and its Unlink each count a change to the sub list of every team they moved a row of.
  "team_sub_lists",
]);
/** Every row of every table except the merge's own records, in a stable order. */
function snapshot(sql: Sql) {
  const tables = sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    )
    .toArray()
    .map((t) => t.name)
    .filter((name) => !SKIP.has(name));
  return Object.fromEntries(
    tables.map((name) => [
      name,
      sql
        .exec<Record<string, SqlStorageValue>>(`SELECT * FROM ${name}`)
        .toArray()
        // The poll revision moves with every write, a merge and its Unlink included.
        .map(({ gameday_revision: _, ...row }) => JSON.stringify(row))
        .sort(),
    ]),
  );
}
const SHARPENING = [
  "reservations",
  "events",
  "requests",
  "usage_log",
  "sharpen_offers",
];
const pick = (snap: Record<string, string[]>, names: string[]) =>
  Object.fromEntries(names.map((n) => [n, snap[n]]));
const rows = (sql: Sql, query: string, ...values: SqlStorageValue[]) =>
  sql.exec<Record<string, SqlStorageValue>>(query, ...values).toArray();

let sequence = 0;
function inServer<T>(
  run: (sql: Sql, storage: DurableObjectStorage) => T,
  name = `team-merge-${sequence++}`,
) {
  return runInDurableObject(namespace().getByName(name), (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    return run(state.storage.sql, state.storage);
  });
}
const merge = (fields?: Record<string, string>) => ({
  action: "player-merge",
  personId: "px",
  discordId: userId,
  ...(fields ? { fields } : {}),
});
const unlink = { action: "player-account-unlink", discordId: userId };

describe("merging an account into a player", () => {
  it("moves the current room attribution without claiming a later correction on unlink", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec(
        "INSERT INTO game_room_reports (game_id, label, reported_by, reported_at) VALUES ('g1','12','pa',1), ('g2','14','pa',1)",
      );
      const authors = () =>
        rows(sql, "SELECT reported_by FROM game_room_reports ORDER BY game_id");
      act(sql, manager, merge());
      expect(authors()).toEqual([{ reported_by: "px" }, { reported_by: "px" }]);
      sql.exec(
        "UPDATE game_room_reports SET version=version+1, label='15' WHERE game_id='g2'",
      );
      act(sql, manager, unlink);
      expect(authors()).toEqual([{ reported_by: "pa" }, { reported_by: "px" }]);
    }));

  it("joins handovers: none to oneself, and one a team", () =>
    inServer((sql) => {
      seed(sql);
      const hand = (id: string, team: string, from: string, to: string) =>
        sql.exec(
          `INSERT INTO captain_handovers (id, team_id, from_person, to_person, first_day, last_day, starts_at, ends_at, back_at, made_at)
           VALUES (?, ?, ?, ?, '2026-12-22', '2026-12-28', 1, 2, 2, ?)`,
          id,
          team,
          from,
          to,
          id === "newer" ? 2 : 1,
        );
      hand("self", "blue", "pa", "px");
      hand("older", "red", "pa", "pz");
      hand("newer", "red", "px", "pz");
      hand("theirs", "red", "pz", "pa");
      act(sql, manager, merge());
      expect(
        rows(
          sql,
          "SELECT id, from_person, to_person FROM captain_handovers ORDER BY id",
        ),
      ).toEqual([
        { id: "newer", from_person: "px", to_person: "pz" },
        { id: "theirs", from_person: "pz", to_person: "px" },
      ]);
    }));

  it("keeps the account holder's fields by default and falls back to the player's when empty", () =>
    inServer((sql) => {
      seed(sql);
      act(sql, manager, merge());
      expect(
        rows(sql, "SELECT name, number, team_id FROM people WHERE id = 'px'"),
      ).toEqual([{ name: "Jane D", number: "17", team_id: "blue" }]);
      expect(
        rows(sql, "SELECT merged_into, merged_at FROM people WHERE id = 'pa'"),
      ).toEqual([{ merged_into: "px", merged_at: NOW }]);
      expect(
        rows(
          sql,
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          userId,
        ),
      ).toEqual([{ person_id: "px" }]);
    }));

  it("takes the player's value for each field chosen so", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec(
        "UPDATE people SET number = '9', team_id = 'red' WHERE id = 'pa'",
      );
      act(
        sql,
        manager,
        merge({ name: "player", number: "account", team: "player" }),
      );
      expect(
        rows(sql, "SELECT name, number, team_id FROM people WHERE id = 'px'"),
      ).toEqual([{ name: "Jane Doe", number: "9", team_id: "blue" }]);
    }));

  it("refuses a bad choice, a held player, a merged account, and a non-manager", () =>
    inServer((sql) => {
      seed(sql);
      expect(() => act(sql, manager, merge({ name: "both" }))).toThrow(
        "Choose a value for each field.",
      );
      expect(() => act(sql, manager, { ...merge(), personId: "pb" })).toThrow(
        "That player has an account.",
      );
      expect(() => act(sql, manager, { ...merge(), personId: "pa" })).toThrow(
        "That account is linked to this player.",
      );
      expect(() =>
        act(sql, manager, { ...merge(), personId: "nobody" }),
      ).toThrow("Player not found.");
      expect(() => act(sql, captain, merge())).toThrow(
        "Only a manager can do this.",
      );
      expect(() => act(sql, captain, unlink)).toThrow(
        "Only a manager can do this.",
      );
      expect(() => act(sql, manager, unlink)).toThrow(
        "That account is not merged.",
      );
      act(sql, manager, merge());
      expect(() => act(sql, manager, merge())).toThrow(
        "That account is already merged.",
      );
      // The merged-away person is gone from the page and cannot be a target.
      person(sql, "py", "Spare", "");
      expect(() =>
        linkAccount(
          sql,
          OTHER,
          "pa",
          { name: "account", number: "account", team: "account" },
          MANAGER,
          NOW,
        ),
      ).toThrow("Player not found.");
      expect(
        playersView(sql, manager)?.players.map((p) => p.personId),
      ).not.toContain("pa");
    }));

  it("grants and revokes team access as a roster entry is linked and unlinked without roles", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec("DELETE FROM team_players WHERE person_id='pa'");
      sql.exec("DELETE FROM team_rank_overrides");
      const rank = () =>
        gameWho(
          sql,
          { captainRoleId: "", alternateRoleId: "" },
          { manager: false },
          { id: userId, roles: [] },
        ).rank("blue");
      expect(rank()).toBeNull();
      act(sql, manager, merge());
      expect(rank()).toBe("player");
      act(sql, manager, unlink);
      expect(rank()).toBeNull();
    }));

  it("moves rows, records the colliding ones, and leaves sharpening data alone", () =>
    inServer((sql) => {
      seed(sql);
      const before = snapshot(sql);
      const result = act(sql, manager, merge());
      expect(result).toMatchObject({ moved: 11, dropped: 8 });
      expect(
        rows(
          sql,
          "SELECT team_id FROM team_players WHERE person_id = 'px' ORDER BY team_id",
        ),
      ).toEqual([{ team_id: "blue" }, { team_id: "red" }]);
      // Answers: the player's own answer wins a collision.
      expect(
        rows(
          sql,
          "SELECT game_id, person_id, status FROM availability ORDER BY game_id",
        ),
      ).toEqual([
        { game_id: "g1", person_id: "px", status: "out" },
        { game_id: "g2", person_id: "px", status: "in" },
      ]);
      // Event answers: the newest answer wins a clash.
      expect(
        rows(
          sql,
          "SELECT event_id, person_id, status FROM event_answers ORDER BY event_id",
        ),
      ).toEqual([
        { event_id: "ev1", person_id: "px", status: "in" },
        { event_id: "ev2", person_id: "px", status: "in" },
      ]);
      // A ranking moves whole: both are the person's own, so the account holder's wins.
      expect(
        rows(
          sql,
          "SELECT person_id, position FROM position_ranks ORDER BY position",
        ),
      ).toEqual([
        { person_id: "px", position: "C" },
        { person_id: "px", position: "D" },
      ]);
      // A lineup holds a person once: the account's slot is vacated.
      expect(
        rows(sql, "SELECT slot, person_id FROM roster_slots ORDER BY slot"),
      ).toEqual([
        { slot: "C1", person_id: null },
        { slot: "W1", person_id: "px" },
      ]);
      expect(
        rows(
          sql,
          "SELECT subject_id, target_ref FROM link_suggestions ORDER BY target_ref",
        ),
      ).toEqual([
        { subject_id: "px", target_ref: "khl:1:900001" },
        { subject_id: "px", target_ref: "khl:1:900002" },
      ]);
      expect(rows(sql, "SELECT claimed_by FROM ca_alerts")).toEqual([
        { claimed_by: "px" },
      ]);
      expect(
        rows(sql, "SELECT created_by, updated_by FROM team_events"),
      ).toEqual([{ created_by: "px", updated_by: "px" }]);
      // A flag on the account's old person does not apply to the player.
      expect(rows(sql, "SELECT subject FROM review_flags")).toEqual([
        { subject: "person:pa" },
      ]);
      const [record] = rows(sql, "SELECT * FROM player_merges");
      expect(record).toMatchObject({
        from_person: "pa",
        to_person: "px",
        discord_id: userId,
        actor_id: MANAGER,
        at: NOW,
        undone_at: null,
      });
      const dropped = JSON.parse(String(record?.dropped)) as {
        table: string;
      }[];
      expect(dropped.map((d) => d.table).sort()).toEqual([
        "attendance",
        "availability",
        "event_answers",
        "event_answers",
        "link_suggestions",
        "position_ranks",
        "roster_slots",
        "team_players",
      ]);
      expect(pick(snapshot(sql), SHARPENING)).toEqual(pick(before, SHARPENING));
      expect(
        rows(
          sql,
          "SELECT person_id, subject, before, actor_id FROM team_audit",
        ),
      ).toEqual([
        { person_id: "px", subject: "merge", before: null, actor_id: MANAGER },
      ]);
    }));
});

describe("Unlink", () => {
  it("names the person who stays as a season goal's setter, and puts it back", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec(
        "INSERT INTO season_goals (team_id, season, kind, number, set_by, set_at, version) VALUES ('blue', 's', 'wins', 10, 'pa', 1, 1)",
      );
      const setter = () => rows(sql, "SELECT set_by FROM season_goals");
      act(sql, manager, merge());
      expect(setter()).toEqual([{ set_by: "px" }]);
      act(sql, manager, unlink);
      expect(setter()).toEqual([{ set_by: "pa" }]);
    }));

  it("restores exactly the state before the merge", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec("UPDATE people SET number = '9' WHERE id = 'pa'");
      const before = snapshot(sql);
      act(sql, manager, merge({ name: "player" }));
      expect(snapshot(sql)).not.toEqual(before);
      expect(act(sql, manager, unlink)).toEqual({
        personId: "pa",
        notRestored: {},
      });
      expect(snapshot(sql)).toEqual(before);
      expect(rows(sql, "SELECT undone_at FROM player_merges")).toEqual([
        { undone_at: NOW },
      ]);
      expect(
        rows(
          sql,
          "SELECT person_id, before IS NOT NULL AS b, after IS NOT NULL AS a FROM team_audit ORDER BY id",
        ),
      ).toEqual([
        { person_id: "px", b: 0, a: 1 },
        { person_id: "px", b: 1, a: 0 },
      ]);
      // The account can be merged again after Unlink.
      act(sql, manager, merge());
      expect(
        rows(
          sql,
          "SELECT count(*) AS n FROM player_merges WHERE undone_at IS NULL",
        ),
      ).toEqual([{ n: 1 }]);
    }));

  it("keeps what the player gained after the merge, and skips a row whose game is gone", () =>
    inServer((sql) => {
      seed(sql);
      act(sql, manager, merge());
      game(sql, "g3");
      answer(sql, "g3", "px", "in");
      // g1's collided answer can no longer return once g1 is gone.
      sql.exec("DELETE FROM roster_slots WHERE game_id = 'g1'");
      sql.exec("DELETE FROM rosters WHERE game_id = 'g1'");
      sql.exec("DELETE FROM availability WHERE game_id = 'g1'");
      sql.exec("DELETE FROM attendance WHERE game_id = 'g1'");
      sql.exec("DELETE FROM sharpen_offers");
      sql.exec("DELETE FROM games WHERE id = 'g1'");
      act(sql, manager, unlink);
      expect(
        rows(
          sql,
          "SELECT game_id, person_id FROM availability ORDER BY game_id",
        ),
      ).toEqual([
        { game_id: "g2", person_id: "pa" },
        { game_id: "g3", person_id: "px" },
      ]);
    }));

  it("survives a restart between merge and Unlink, and rolls back a merge that fails part way", async () => {
    const name = `team-merge-restart-${sequence++}`;
    const before = await inServer((sql) => {
      seed(sql);
      return snapshot(sql);
    }, name);
    await inServer((sql, storage) => {
      expect(() =>
        storage.transactionSync(() => {
          act(sql, manager, merge());
          throw new Error("crash");
        }),
      ).toThrow("crash");
      expect(snapshot(sql)).toEqual(before);
      expect(rows(sql, "SELECT count(*) AS n FROM player_merges")).toEqual([
        { n: 0 },
      ]);
      storage.transactionSync(() => act(sql, manager, merge()));
    }, name);
    await inServer((sql) => {
      expect(
        rows(
          sql,
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          userId,
        ),
      ).toEqual([{ person_id: "px" }]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    }, name);
  });
});

describe("Hone+ identities", () => {
  const join = { action: "player-join", keepId: "pa", dropId: "px" };
  function film(sql: Sql) {
    seed(sql);
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('blue',1,1)",
    );
    sql.exec(
      "UPDATE games SET kind='practice',starts_at=?,ends_at=?",
      NOW - 3600,
      NOW,
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,
          home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
        SELECT 'review-'||id,team_id,id,id,'own',kind,?,'complete',1,1,starts_at,
          'blue','red','Blue','Red','home',CASE id
            WHEN 'g1' THEN '{"assignment":{"numbers":[{"number":0,"goalie":false,"color":14}]}}'
            WHEN 'g2' THEN '{"assignment":{"numbers":[{"number":17,"goalie":true,"color":2}]}}'
            ELSE '{}' END,'{}',1 FROM games`,
      CAPTAIN,
    );
    sql.exec(`INSERT INTO hone_numbers(job,person_id,number,goalie,color)
      VALUES ('review-g1','pa',0,0,14),('review-g2','px',17,1,2)`);
    sql.exec(
      `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
      VALUES ('example','review-g1','example','rink',0,5,3,90,?)`,
      NOW + 60,
    );
    sql.exec(
      `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
      VALUES ('example','home','touch',1,1,?,3)`,
      printKey(0, 14),
    );
  }

  it("moves the reviewed jersey and keeps a later dispute when the account unlinks", () =>
    inServer((sql) => {
      film(sql);
      const reads = (id: string) =>
        evidence(sql, "blue", NOW, id, false).personal;
      const before = reads("pa");
      expect(before).toMatchObject([{ key: "touch", seen: 1 }]);
      expect(reads("px")).toEqual([]);
      act(sql, manager, merge());
      expect(reads("pa")).toEqual([]);
      expect(reads("px")).toEqual(before);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE number=0");
      expect(reads("px")).toEqual([]);
      expect(act(sql, manager, unlink)).toEqual({
        personId: "pa",
        notRestored: {},
      });
      expect(rows(sql, "SELECT * FROM hone_numbers ORDER BY job")).toEqual([
        {
          job: "review-g1",
          person_id: "pa",
          number: 0,
          color: 14,
          goalie: 0,
          disputed: 1,
          sheet: 0,
        },
        {
          job: "review-g2",
          person_id: "px",
          number: 17,
          color: 2,
          goalie: 1,
          disputed: 0,
          sheet: 0,
        },
      ]);
      expect(reads("pa")).toEqual([]);
    }));

  it("does not undo a replacement jersey or revive a withdrawn review", () =>
    inServer((sql) => {
      film(sql);
      sql.exec("UPDATE hone_numbers SET person_id='pa'");
      act(sql, manager, merge());
      sql.exec("UPDATE hone_numbers SET number=33 WHERE number=0");
      sql.exec("DELETE FROM hone_numbers WHERE number=17");
      expect(act(sql, manager, unlink)).toMatchObject({
        notRestored: { film: 2 },
        message: "2 film reviews were not restored.",
      });
      expect(rows(sql, "SELECT person_id,number FROM hone_numbers")).toEqual([
        { person_id: "px", number: 33 },
      ]);
    }));

  it("does not undo a replacement sweater with the same number and role", () =>
    inServer((sql) => {
      film(sql);
      act(sql, manager, merge());
      const moved = rows(
        sql,
        `SELECT json_extract(value,'$.key.color') color
        FROM player_merges,json_each(moved) WHERE json_extract(value,'$.table')='hone_numbers'`,
      );
      expect(moved).toEqual([{ color: 14 }]);
      sql.exec("UPDATE hone_numbers SET color=1 WHERE job='review-g1'");
      expect(act(sql, manager, unlink)).toMatchObject({
        notRestored: { film: 1 },
      });
      expect(
        rows(
          sql,
          "SELECT person_id,color FROM hone_numbers WHERE job='review-g1'",
        ),
      ).toEqual([{ person_id: "px", color: 1 }]);
    }));

  it.each([0, 4])(
    "only restores an old move without a color if the current sweater is unconfirmed (color %i)",
    (color) =>
      inServer((sql) => {
        film(sql);
        sql.exec("UPDATE hone_numbers SET color=0 WHERE job='review-g1'");
        act(sql, manager, merge());
        sql.exec(`UPDATE player_merges SET moved=json_remove(moved,
        (SELECT fullkey||'.key.color' FROM json_each(moved) WHERE json_extract(value,'$.table')='hone_numbers'))`);
        sql.exec(
          "UPDATE hone_numbers SET color=? WHERE job='review-g1'",
          color,
        );
        expect(act(sql, manager, unlink)).toMatchObject({
          notRestored: color ? { film: 1 } : {},
        });
        expect(
          rows(
            sql,
            "SELECT person_id,color FROM hone_numbers WHERE job='review-g1'",
          ),
        ).toEqual([{ person_id: color ? "px" : "pa", color }]);
      }),
  );

  it("keeps another account's matching number separate through link and unlink", () =>
    inServer((sql) => {
      film(sql);
      sql.exec(`INSERT INTO hone_numbers(job,person_id,number,goalie,color)
        VALUES ('review-g1','pb',0,0,2);
        UPDATE hone_jobs SET request=json_insert(request,'$.assignment.numbers[#]',
          json('{"number":0,"color":2,"goalie":false}')) WHERE id='review-g1'`);
      const reads = (id: string) =>
        evidence(sql, "blue", NOW, id, false).personal;
      const before = snapshot(sql);
      expect(reads("pa")).toMatchObject([{ key: "touch", seen: 1 }]);
      expect(reads("pb")).toEqual([]);
      act(sql, manager, merge());
      expect(reads("px")).toMatchObject([{ key: "touch", seen: 1 }]);
      expect(reads("pb")).toEqual([]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    }));

  it.each([0, 17])(
    "refuses a second sweater (#%i) in one review before a link, join preview or join can change anything",
    (number) =>
      inServer((sql) => {
        film(sql);
        sql.exec(
          `INSERT INTO hone_numbers(job,person_id,number,goalie,disputed,color)
        VALUES ('review-g1','px',?,?,1,2)`,
          number,
          Number(number === 17),
        );
        for (const state of ["complete", "reserved", "running", "uncertain"]) {
          sql.exec(
            "UPDATE hone_jobs SET state=?,active=? WHERE id='review-g1'",
            state,
            Number(state === "complete"),
          );
          const before = snapshot(sql);
          for (const run of [
            () => act(sql, manager, merge()),
            () => joinPreview(sql, "pa", "px"),
            () => act(sql, manager, join),
          ])
            expect(run).toThrow(/different jerseys/);
          expect(snapshot(sql)).toEqual(before);
          expect(rows(sql, "SELECT id FROM player_merges")).toEqual([]);
        }
      }),
  );

  it.each([0, 14])(
    "restores a collision from a failed attempt without blocking a later link (color %i)",
    (color) =>
      inServer((sql) => {
        film(sql);
        sql.exec("DELETE FROM hone_clips");
        sql.exec(
          "UPDATE hone_numbers SET color=? WHERE job='review-g1'",
          color,
        );
        sql.exec(
          "UPDATE hone_jobs SET state='failed', active=0 WHERE id='review-g1'",
        );
        sql.exec(`INSERT INTO hone_numbers(job,person_id,number,goalie,color)
        VALUES ('review-g1','px',17,1,2)`);
        const before = snapshot(sql);
        act(sql, manager, merge());
        if (!color)
          sql.exec(`UPDATE player_merges SET dropped=json_remove(dropped,
          (SELECT fullkey||'.row.color' FROM json_each(dropped) WHERE json_extract(value,'$.table')='hone_numbers'))`);
        expect(
          rows(
            sql,
            "SELECT person_id,number FROM hone_numbers WHERE job='review-g1'",
          ),
        ).toEqual([{ person_id: "px", number: 17 }]);
        act(sql, manager, unlink);
        expect(snapshot(sql)).toEqual(before);
      }),
  );

  function manual(
    sql: Sql,
    person: "pa" | "px",
    number: number,
    role = "skater",
  ) {
    sql.exec(
      "INSERT OR REPLACE INTO game_film(game_id,person_id,report) VALUES ('g1',?,?)",
      person,
      JSON.stringify({ number, role, seconds: 55, url: "" }),
    );
    sql.exec(
      "INSERT INTO team_audit(team_id,subject,after,actor_id,at) VALUES ('blue','film','g1','tester',?)",
      NOW * 1000,
    );
  }

  it.each(["unchanged", "number", "same", "role", "legacy"])(
    "only unlinks the original report, including a reissued number (%s)",
    (change) =>
      inServer((sql) => {
        seed(sql);
        manual(sql, "pa", 0);
        act(sql, manager, merge());
        if (change === "legacy") {
          sql.exec(
            "UPDATE player_merges SET moved=json_array(json_object('table','game_film','key',json_object('game_id','g1')))",
          );
        }
        if (change === "same") manual(sql, "px", 0);
        if (change === "number" || change === "legacy") manual(sql, "px", 13);
        if (change === "role") manual(sql, "px", 0, "goalie");
        expect(act(sql, manager, unlink)).toMatchObject({
          notRestored: change === "unchanged" ? {} : { film: 1 },
        });
        expect(rows(sql, "SELECT person_id FROM game_film")).toEqual([
          { person_id: change === "unchanged" ? "pa" : "px" },
        ]);
      }),
  );

  it("keeps a later import and withholds a conflicting reading after unlink", () =>
    inServer((sql) => {
      film(sql);
      act(sql, manager, merge());
      manual(sql, "px", 0);
      act(sql, manager, unlink);
      expect(rows(sql, "SELECT person_id FROM game_film")).toEqual([
        { person_id: "px" },
      ]);
      expect(
        rows(
          sql,
          "SELECT person_id,disputed FROM hone_numbers WHERE job='review-g1'",
        ),
      ).toEqual([{ person_id: "pa", disputed: 1 }]);
      expect(evidence(sql, "blue", NOW, "pa", false).personal).toEqual([]);
    }));

  it.each(["two reports", "role", "number", "two jobs"])(
    "requires one jersey per person before linking roster rows (%s)",
    (change) =>
      inServer((sql) => {
        film(sql);
        if (change === "two reports") manual(sql, "pa", 0);
        if (change === "two jobs")
          sql.exec("UPDATE hone_jobs SET game_id='g1' WHERE id='review-g2'");
        else
          manual(
            sql,
            "px",
            change === "role" ? 0 : 17,
            change === "role" ? "goalie" : "skater",
          );
        const before = snapshot(sql);
        for (const run of [
          () => act(sql, manager, merge()),
          () => joinPreview(sql, "pa", "px"),
          () => act(sql, manager, join),
        ]) {
          expect(run).toThrow(/different jerseys/);
          expect(snapshot(sql)).toEqual(before);
        }
      }),
  );

  function training(sql: Sql) {
    sql.exec(`INSERT INTO team_rank_overrides(team_id,person_id,rank,set_by,set_at)
      VALUES ('blue','pa','captain','test',1)`);
    sql.exec(`INSERT INTO team_players(team_id,person_id,added_by,added_at)
      VALUES ('blue','pb','test',1),('blue','pm','test',1)`);
    const actor = (user: string, staff = false) => ({
      userId: user,
      staff,
      teamId: "blue",
      now: NOW,
      priorities: [],
      personId: sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM profiles WHERE discord_id=?",
          user,
        )
        .one().person_id,
    });
    const read = (user: string, staff = false) =>
      practiceState(sql, actor(user, staff));
    function share(user: string, participants: string[], staff = false) {
      const a = actor(user, staff);
      const saved = applyPractice(sql, a, read(user, staff).revision, {
        op: "build",
        participants,
        setup: {
          people: 2,
          goalie: false,
          minutes: 30,
          small: false,
          basics: false,
        },
      });
      return applyPractice(sql, a, saved.revision, { op: "share" });
    }
    return { actor, read, share };
  }

  it("withdraws owned and received snapshots on link and unlink without moving private training", () =>
    inServer((sql, storage) => {
      seed(sql);
      const { actor, read, share } = training(sql);
      applyPractice(sql, actor(userId), 0, {
        op: "favorite",
        drill: 2,
        save: true,
      });
      applyPractice(sql, actor(userId), 1, {
        op: "complete",
        people: 1,
        goalie: false,
        drills: [8],
      });
      const mine = share(userId, ["pa", "pb"]);
      const staff = share(userId, ["pb", "pm"], true);
      const teammate = share(OTHER, ["pb", "px"]);
      share(MANAGER, ["pm", "pb"]);
      const untouched = read(MANAGER);
      expect(rows(sql, "SELECT id FROM hone_skates")).toHaveLength(4);
      const before = snapshot(sql);
      expect(() =>
        storage.transactionSync(() => {
          act(sql, manager, merge());
          throw new Error("rollback");
        }),
      ).toThrow("rollback");
      expect(snapshot(sql)).toEqual(before);
      act(sql, manager, merge());
      expect(read(userId)).toMatchObject({
        shared: [],
        favorites: [2],
        log: mine.log,
        revision: mine.revision + 1,
        plan: { ...mine.plan, participants: [] },
      });
      expect(read(userId, true).plan).toEqual(staff.plan);
      expect(read(OTHER).plan?.participants).toEqual([]);
      expect(read(MANAGER).plan).toEqual(untouched.plan);
      expect(read(MANAGER).revision).toBe(untouched.revision);
      expect(rows(sql, "SELECT owner FROM hone_skates")).toEqual([
        { owner: MANAGER },
      ]);
      expect(
        rows(sql, "SELECT person_id FROM hone_skaters ORDER BY person_id"),
      ).toEqual([{ person_id: "pb" }, { person_id: "pm" }]);
      expect(() =>
        applyPractice(sql, actor(userId, true), staff.revision, {
          op: "share",
        }),
      ).toThrow(/changed/);
      expect(() =>
        applyPractice(sql, actor(OTHER), teammate.revision, { op: "share" }),
      ).toThrow(/changed/);
      expect(() =>
        applyPractice(sql, actor(OTHER), read(OTHER).revision, { op: "share" }),
      ).toThrow(/every player/);
      share(OTHER, ["pb", "px"]);
      expect(read(userId).shared).toHaveLength(1);
      act(sql, manager, unlink);
      expect(read(userId)).toMatchObject({
        shared: [],
        favorites: [2],
        log: mine.log,
        plan: { participants: [] },
      });
      expect(read(OTHER).plan?.participants).toEqual([]);
      act(sql, manager, merge());
      expect(read(userId).shared).toEqual([]);
      expect(rows(sql, "SELECT owner FROM hone_skates")).toEqual([
        { owner: MANAGER },
      ]);
    }));

  it("joins a duplicate permanently without inheriting its invitation or removing the keeper's", () =>
    inServer((sql) => {
      film(sql);
      const { read, share } = training(sql);
      share(MANAGER, ["pm", "pa"]);
      share(OTHER, ["pb", "px"]);
      const keep = read(userId).shared;
      expect(keep).toHaveLength(1);
      act(sql, manager, join);
      expect(
        rows(sql, "SELECT person_id,number FROM hone_numbers ORDER BY job"),
      ).toEqual([
        { person_id: "pa", number: 0 },
        { person_id: "pa", number: 17 },
      ]);
      expect(read(userId).shared).toMatchObject([
        {
          id: keep[0]?.id,
          participants: [{ id: "pm" }, { id: "pa", number: "17" }],
        },
      ]);
      expect(read(OTHER).plan?.participants).toEqual([]);
      expect(rows(sql, "SELECT owner FROM hone_skates")).toEqual([
        { owner: MANAGER },
      ]);
      expect(() => act(sql, manager, unlink)).toThrow(/not merged/);
    }));
});

const PUBLISHED = JSON.stringify([
  { slot: "C1", personId: "pa", rankUsed: 1 },
  { slot: "W1", personId: "px", rankUsed: 1 },
  { slot: "D1", personId: null, rankUsed: null },
]);
const published = (sql: Sql, gameId: string) =>
  JSON.parse(
    String(
      rows(
        sql,
        "SELECT published_slots FROM rosters WHERE game_id = ?",
        gameId,
      )[0]?.published_slots,
    ),
  ) as { slot: string; personId: string | null; rankUsed: number | null }[];

describe("the published lineup", () => {
  /** g1: both people in the published lineup. g2: only the account's person, and a slot it vacated. */
  function publish(sql: Sql) {
    sql.exec(
      "UPDATE rosters SET state = 'published', published_slots = ? WHERE game_id = 'g1'",
      PUBLISHED,
    );
    sql.exec("INSERT INTO rosters (game_id, updated_at) VALUES ('g2', 1)");
    sql.exec(
      "UPDATE rosters SET state = 'published', published_slots = ? WHERE game_id = 'g2'",
      JSON.stringify([{ slot: "C1", personId: "pa", rankUsed: 2 }]),
    );
    sql.exec(
      "INSERT INTO roster_slots (game_id, slot, person_id, position, line, vacated_by) VALUES ('g2', 'C1', 'pa', 'C', 1, NULL), ('g2', 'W1', NULL, 'W', 1, 'pa')",
    );
  }

  it("names the merged person, opens a duplicate spot, and is restored by Unlink", () =>
    inServer((sql) => {
      seed(sql);
      publish(sql);
      const before = snapshot(sql);
      act(sql, manager, merge());
      expect(published(sql, "g1")).toEqual([
        { slot: "C1", personId: null, rankUsed: null },
        { slot: "W1", personId: "px", rankUsed: 1 },
        { slot: "D1", personId: null, rankUsed: null },
      ]);
      expect(published(sql, "g2")).toEqual([
        { slot: "C1", personId: "px", rankUsed: 2 },
      ]);
      expect(
        rows(
          sql,
          "SELECT slot, vacated_by FROM roster_slots WHERE game_id = 'g2' AND vacated_by IS NOT NULL",
        ),
      ).toEqual([{ slot: "W1", vacated_by: "px" }]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    }));

  it("restores only the spots still where the merge put them", () =>
    inServer((sql) => {
      seed(sql);
      publish(sql);
      act(sql, manager, merge());
      // A lineup published after the merge fills C1 with someone else.
      sql.exec(
        "UPDATE rosters SET published_slots = ? WHERE game_id = 'g1'",
        JSON.stringify([
          { slot: "C1", personId: "pb", rankUsed: 1 },
          { slot: "W1", personId: "px", rankUsed: 1 },
        ]),
      );
      const result = act(sql, manager, unlink);
      expect(published(sql, "g1")[0]).toEqual({
        slot: "C1",
        personId: "pb",
        rankUsed: 1,
      });
      expect(published(sql, "g2")).toEqual([
        { slot: "C1", personId: "pa", rankUsed: 2 },
      ]);
      expect(result).toMatchObject({ notRestored: { lineups: 1 } });
    }));
});

describe("a whole ranking", () => {
  const give = (sql: Sql, who: string, position: string, source: string) =>
    sql.exec(
      "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, ?, 1, ?, 'test', 1)",
      who,
      position,
      source,
    );
  const owner = (sql: Sql, position: string) =>
    rows(
      sql,
      "SELECT person_id FROM position_ranks WHERE position = ?",
      position,
    );
  /** The account's ranking is G and the player's is W. */
  const run = (account: string, player: string, winner: "G" | "W") =>
    inServer((sql) => {
      seed(sql);
      sql.exec("DELETE FROM position_ranks");
      give(sql, "pa", "G", account);
      give(sql, "px", "W", player);
      const before = snapshot(sql);
      act(sql, manager, merge());
      expect(owner(sql, winner)).toEqual([{ person_id: "px" }]);
      expect(owner(sql, winner === "G" ? "W" : "G")).toEqual([]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    });
  it("keeps the account's own over an imported one", () =>
    run("self", "import", "G"));
  it("keeps the player's own over an imported one", () =>
    run("import", "self", "W"));
  it("keeps a Captain's over an imported one", () => run("import", "ca", "W"));
  it("keeps the player's own over a Captain's", () => run("ca", "self", "W"));
  it("takes the account holder's when both have the same source", () =>
    run("ca", "ca", "G"));
});

describe("Skater or Goalie on a merge", () => {
  const kind = (sql: Sql, who: string, k: string, source: string) =>
    sql.exec(
      "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES (?, '', ?, ?, 'test', 1)",
      who,
      k,
      source,
    );
  const rank = (sql: Sql, who: string, source: string) =>
    sql.exec(
      "INSERT INTO position_ranks (person_id, position, rank, source, updated_by, updated_at) VALUES (?, 'C', 1, ?, 'test', 1)",
      who,
      source,
    );
  const run = (
    setup: (sql: Sql) => void,
    expected: { kind: string; ranks: number },
  ) =>
    inServer((sql) => {
      seed(sql);
      sql.exec("DELETE FROM position_ranks");
      sql.exec("DELETE FROM player_kinds");
      setup(sql);
      const before = snapshot(sql);
      act(sql, manager, merge());
      expect(
        rows(sql, "SELECT person_id, kind FROM player_kinds ORDER BY 1"),
      ).toEqual([{ person_id: "px", kind: expected.kind }]);
      expect(
        rows(
          sql,
          "SELECT count(*) AS n FROM position_ranks WHERE person_id = 'px'",
        ),
      ).toEqual([{ n: expected.ranks }]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    });
  it("keeps the account's own Goalie over an imported Skater", () =>
    run(
      (sql) => {
        kind(sql, "pa", "goalie", "self");
        kind(sql, "px", "skater", "import");
        rank(sql, "px", "import");
      },
      { kind: "goalie", ranks: 0 },
    ));
  it("takes the account's own Skater and its ranks over an imported Goalie", () =>
    run(
      (sql) => {
        kind(sql, "pa", "skater", "self");
        rank(sql, "pa", "self");
        kind(sql, "px", "goalie", "import");
      },
      { kind: "skater", ranks: 1 },
    ));
  it("a hand-added player's Captain answer for a team stands over an imported default, and is replaced by the account's own", () =>
    run(
      (sql) => {
        kind(sql, "pa", "skater", "import");
        sql.exec(
          "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('px', 'blue', 'goalie', 'ca', 'test', 1)",
        );
      },
      { kind: "goalie", ranks: 0 },
    ));
  it("drops the losing person's team rows beside the winner's default", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec("DELETE FROM position_ranks");
      sql.exec("DELETE FROM player_kinds");
      kind(sql, "pa", "skater", "self");
      sql.exec(
        "INSERT INTO player_kinds (person_id, team_id, kind, source, updated_by, updated_at) VALUES ('px', 'blue', 'goalie', 'ca', 'test', 1)",
      );
      const before = snapshot(sql);
      act(sql, manager, merge());
      expect(
        rows(sql, "SELECT person_id, team_id, kind FROM player_kinds"),
      ).toEqual([{ person_id: "px", team_id: "", kind: "skater" }]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    }));
  it("Unlink after the survivor changed their kind gives the account the answer it gave last and the player their own", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec("DELETE FROM position_ranks");
      sql.exec("DELETE FROM player_kinds");
      kind(sql, "pa", "goalie", "self");
      kind(sql, "px", "skater", "import");
      act(sql, manager, merge());
      savePositions(
        sql,
        "px",
        { kind: "skater", C: 1, W: null, D: null },
        "self",
        "px",
      );
      act(sql, manager, unlink);
      expect(
        rows(
          sql,
          "SELECT person_id, team_id, kind, source FROM player_kinds ORDER BY 1",
        ),
      ).toEqual([
        { person_id: "pa", team_id: "", kind: "skater", source: "self" },
        { person_id: "px", team_id: "", kind: "skater", source: "import" },
      ]);
    }));
});

describe("Unlink reports what it could not restore", () => {
  it("counts an answer for a deleted game", () =>
    inServer((sql) => {
      seed(sql);
      act(sql, manager, merge());
      sql.exec("DELETE FROM roster_slots WHERE game_id = 'g1'");
      sql.exec("DELETE FROM rosters WHERE game_id = 'g1'");
      sql.exec("DELETE FROM availability WHERE game_id = 'g1'");
      sql.exec("DELETE FROM attendance WHERE game_id = 'g1'");
      sql.exec("DELETE FROM sharpen_offers");
      sql.exec("DELETE FROM games WHERE id = 'g1'");
      const result = act(sql, manager, unlink);
      expect(result).toMatchObject({
        notRestored: { answers: 1, lineups: 1, attendance: 1 },
        message:
          "1 answer, 1 lineup spot and 1 attendance record were not restored.",
      });
      expect(
        rows(sql, "SELECT before FROM team_audit ORDER BY id DESC LIMIT 1"),
      ).toEqual([
        {
          before: expect.stringContaining(
            '"notRestored":{"answers":1,"lineups":1,"attendance":1}',
          ),
        },
      ]);
    }));

  it("counts a lineup spot someone else took", () =>
    inServer((sql) => {
      seed(sql);
      act(sql, manager, merge());
      sql.exec("UPDATE roster_slots SET person_id = 'pb' WHERE slot = 'C1'");
      expect(act(sql, manager, unlink)).toMatchObject({
        notRestored: { lineups: 1 },
        message: "1 lineup spot was not restored.",
      });
    }));

  it("has no message when everything came back", () =>
    inServer((sql) => {
      seed(sql);
      act(sql, manager, merge());
      expect(act(sql, manager, unlink)).not.toHaveProperty("message");
    }));

  it("drops a team the player had before the merge once it is deleted", () =>
    inServer((sql) => {
      seed(sql);
      sql.exec("UPDATE people SET team_id = 'red' WHERE id = 'px'");
      act(sql, manager, merge());
      sql.exec("UPDATE people SET team_id = NULL WHERE id = 'px'");
      sql.exec("DELETE FROM team_players WHERE team_id = 'red'");
      sql.exec("DELETE FROM teams WHERE id = 'red'");
      act(sql, manager, unlink);
      expect(rows(sql, "SELECT team_id FROM people WHERE id = 'px'")).toEqual([
        { team_id: null },
      ]);
    }));
});

describe("Game day after a merge", () => {
  it("moves attendance and awards, keeps the player's row and restores on unlink", () =>
    inServer((sql) => {
      seed(sql);
      const before = snapshot(sql);
      act(sql, manager, merge());
      expect(
        rows(
          sql,
          "SELECT game_id, person_id, status FROM attendance ORDER BY game_id",
        ),
      ).toEqual([
        { game_id: "g1", person_id: "px", status: "here" },
        { game_id: "g2", person_id: "px", status: "here" },
      ]);
      expect(rows(sql, "SELECT person_id FROM game_awards")).toEqual([
        { person_id: "px" },
      ]);
      const result = act(sql, manager, unlink);
      expect(result).not.toHaveProperty("message");
      expect(snapshot(sql)).toEqual(before);
    }));

  it("rewrites a late alert's key and drops its Move In suggestion", () =>
    inServer((sql) => {
      seed(sql);
      const detail = (key: string, suggest?: string) =>
        JSON.stringify({
          title: "t",
          lines: [],
          key,
          ...(suggest
            ? { suggest: { slot: "C1", personId: suggest, revision: 1 } }
            : {}),
        });
      sql.exec(
        "INSERT INTO ca_alerts (id, team_id, game_id, kind, detail, mention, created_at) VALUES ('late-out:g1:1', 'blue', 'g1', 'late-out', ?, 1, 1), ('late-out:g2:1', 'blue', 'g2', 'late-out', ?, 1, 1)",
        detail("pb:7", "pa"),
        detail("pa:8", "pb"),
      );
      act(sql, manager, merge());
      const parsed = (id: string) =>
        JSON.parse(
          String(
            rows(sql, "SELECT detail FROM ca_alerts WHERE id = ?", id)[0]
              ?.detail,
          ),
        );
      expect(parsed("late-out:g1:1")).toMatchObject({ key: "pb:7" });
      expect(parsed("late-out:g1:1")).not.toHaveProperty("suggest");
      expect(parsed("late-out:g2:1")).toMatchObject({
        key: "px:8",
        suggest: { personId: "pb" },
      });
    }));
});

describe("a merge after the account was active", () => {
  it("sends answers and nudges the account made back with it", () =>
    inServer((sql) => {
      seed(sql);
      act(sql, manager, merge());
      game(sql, "g3");
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g3', 'px', 'in', 'web', ?, ?, ?)",
        userId,
        NOW + 5,
        NOW + 5,
      );
      sql.exec(
        "INSERT INTO availability_log (game_id, person_id, status, timing, source, set_by, at) VALUES ('g3', 'px', 'in', 'ontime', 'web', ?, ?)",
        userId,
        NOW + 5,
      );
      sql.exec(
        "INSERT INTO nudges (game_id, person_id, at, by) VALUES ('g3', 'px', ?, 'auto')",
        NOW + 6,
      );
      // The captain's answer for the league player stays with the player.
      answer(sql, "g3", "pb", "in");
      act(sql, manager, unlink);
      for (const table of ["availability", "availability_log", "nudges"])
        expect(
          rows(
            sql,
            `SELECT person_id FROM ${table} WHERE game_id = 'g3' AND person_id <> 'pb'`,
          ),
        ).toEqual([{ person_id: "pa" }]);
    }));
});

describe("penalties", () => {
  it("follow the person through a merge and back through Unlink", () =>
    inServer((sql) => {
      seed(sql);
      game(sql, "g3");
      sql.exec(
        "INSERT INTO penalties (id, game_id, team_id, seq, person_id, period, class, source, entered_by, created_at) VALUES ('upload:g3:1', 'g3', 'blue', 1, 'pa', '1', 'minor', 'upload', 'test', 1)",
      );
      act(sql, manager, merge());
      expect(
        rows(sql, "SELECT person_id FROM penalties WHERE id = 'upload:g3:1'"),
      ).toEqual([{ person_id: "px" }]);
      act(sql, manager, unlink);
      expect(
        rows(sql, "SELECT person_id FROM penalties WHERE id = 'upload:g3:1'"),
      ).toEqual([{ person_id: "pa" }]);
    }));
});

describe("a hand-made game's sheet line", () => {
  it("follows the kept person through a merge and back through Unlink, and counts once", () =>
    inServer((sql) => {
      seed(sql);
      game(sql, "g3");
      sql.exec(
        "UPDATE games SET status = 'final', goals_for = 1, goals_against = 0 WHERE id = 'g3'",
      );
      sql.exec(
        "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, goals, source, sheet_hash, fetched_at, person_id) VALUES ('team', 'blue', 'g3', 'name:ann', 'blue', 'Ann', 1, 'upload', 'h', 1, 'pa')",
      );
      expect(myStats(sql, "pa").goals).toBe(1);
      act(sql, manager, merge());
      expect(rows(sql, "SELECT person_id FROM game_player_stats")).toEqual([
        { person_id: "px" },
      ]);
      expect(myStats(sql, "px")).toMatchObject({ games: 1, goals: 1 });
      expect(myStats(sql, "pa").games).toBe(0);
      act(sql, manager, unlink);
      expect(rows(sql, "SELECT person_id FROM game_player_stats")).toEqual([
        { person_id: "pa" },
      ]);
    }));
});

describe("Player app rows on a merge", () => {
  const DUTY = (sql: Sql, who: string, duty = "beer", team = "blue") =>
    sql.exec(
      "INSERT INTO duty_optins (team_id, person_id, duty, at) VALUES (?, ?, ?, 1)",
      team,
      who,
      duty,
    );
  const held = (sql: Sql, g: string, duty: string, who: string, by: string) =>
    sql.exec(
      "INSERT INTO game_duties (game_id, duty, person_id, counted, set_by, set_at) VALUES (?, ?, ?, 1, ?, 1)",
      g,
      duty,
      who,
      by,
    );
  const sub = (sql: Sql, team: string, who: string, by: string, seq: number) =>
    sql.exec(
      "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, 'W', ?, ?, 1)",
      team,
      who,
      seq,
      by,
    );
  const phone = (sql: Sql, who: string, number: string, by: string) =>
    sql.exec(
      "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES (?, ?, ?, 1)",
      who,
      number,
      by,
    );
  const pref = (sql: Sql, who: string, mode: string) =>
    sql.exec(
      "INSERT INTO player_prefs (person_id, sub_requests) VALUES (?, ?)",
      who,
      mode,
    );
  const ask = (sql: Sql, id: string, by: string) =>
    sql.exec(
      "INSERT INTO sub_asks (id, game_id, kind, mode, state, started_by, started_at) VALUES (?, 'g1', 'skater', 'all', 'asking', ?, 1)",
      id,
      by,
    );
  const asked = (sql: Sql, id: string, who: string, state = "asked") =>
    sql.exec(
      "INSERT INTO sub_ask_people (ask_id, person_id, seq, state) VALUES (?, ?, 1, ?)",
      id,
      who,
      state,
    );

  it("counts a change to the sub list of every team a merge or an Unlink moved a row of", () =>
    inServer((sql) => {
      seed(sql);
      sub(sql, "blue", "pa", "pb", 1);
      sub(sql, "red", "pa", "pb", 1);
      sub(sql, "red", "px", "pb", 2);
      const versions = () =>
        rows(
          sql,
          "SELECT team_id, version FROM team_sub_lists ORDER BY team_id",
        );
      act(sql, manager, merge());
      expect(versions()).toEqual([
        { team_id: "blue", version: 1 },
        { team_id: "red", version: 1 },
      ]);
      act(sql, manager, unlink);
      expect(versions()).toEqual([
        { team_id: "blue", version: 2 },
        { team_id: "red", version: 2 },
      ]);
    }));

  it("moves a retired person's rows where the survivor had none, and keeps the survivor's where both had one", () =>
    inServer((sql) => {
      seed(sql);
      DUTY(sql, "pa", "beer");
      DUTY(sql, "pa", "water");
      DUTY(sql, "px", "water");
      held(sql, "g1", "beer", "pa", "pb");
      sub(sql, "blue", "pa", "pb", 1);
      sub(sql, "blue", "pb", "pa", 2);
      sub(sql, "red", "pa", "pb", 1);
      sub(sql, "red", "px", "pb", 2);
      ask(sql, "k1", "pa");
      asked(sql, "k1", "pa");
      phone(sql, "pa", "+15550100", "pa");
      pref(sql, "pa", "any");
      act(sql, manager, merge());
      expect(
        rows(
          sql,
          "SELECT team_id, person_id, duty FROM duty_optins ORDER BY duty",
        ),
      ).toEqual([
        { team_id: "blue", person_id: "px", duty: "beer" },
        { team_id: "blue", person_id: "px", duty: "water" },
      ]);
      expect(rows(sql, "SELECT person_id, set_by FROM game_duties")).toEqual([
        { person_id: "px", set_by: "pb" },
      ]);
      expect(
        rows(
          sql,
          "SELECT team_id, person_id, added_by FROM team_subs ORDER BY team_id, seq",
        ),
      ).toEqual([
        { team_id: "blue", person_id: "px", added_by: "pb" },
        { team_id: "blue", person_id: "pb", added_by: "px" },
        { team_id: "red", person_id: "px", added_by: "pb" },
      ]);
      expect(rows(sql, "SELECT started_by FROM sub_asks")).toEqual([
        { started_by: "px" },
      ]);
      expect(rows(sql, "SELECT person_id FROM sub_ask_people")).toEqual([
        { person_id: "px" },
      ]);
      expect(rows(sql, "SELECT person_id, set_by FROM person_phones")).toEqual([
        { person_id: "px", set_by: "px" },
      ]);
      expect(
        rows(sql, "SELECT person_id, sub_requests FROM player_prefs"),
      ).toEqual([{ person_id: "px", sub_requests: "any" }]);
    }));

  it("keeps the survivor's phone, preferences and ask answer when both had one", () =>
    inServer((sql) => {
      seed(sql);
      phone(sql, "px", "+15550101", "px");
      phone(sql, "pa", "+15550100", "pa");
      pref(sql, "px", "off");
      pref(sql, "pa", "any");
      ask(sql, "k1", "pb");
      asked(sql, "k1", "px", "declined");
      asked(sql, "k1", "pa");
      const before = snapshot(sql);
      act(sql, manager, merge());
      expect(rows(sql, "SELECT person_id, phone FROM person_phones")).toEqual([
        { person_id: "px", phone: "+15550101" },
      ]);
      expect(
        rows(sql, "SELECT person_id, sub_requests FROM player_prefs"),
      ).toEqual([{ person_id: "px", sub_requests: "off" }]);
      expect(rows(sql, "SELECT person_id, state FROM sub_ask_people")).toEqual([
        { person_id: "px", state: "declined" },
      ]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    }));

  it("moves the privacy version seen and keeps the newer one", () =>
    inServer((sql) => {
      seed(sql);
      const seen = (who: string, version: number) =>
        sql.exec(
          "INSERT OR REPLACE INTO hone_privacy_seen VALUES (?, ?)",
          who,
          version,
        );
      const merged = () => {
        const before = snapshot(sql);
        act(sql, manager, merge());
        const kept = rows(sql, "SELECT * FROM hone_privacy_seen");
        act(sql, manager, unlink);
        expect(snapshot(sql)).toEqual(before);
        return kept;
      };
      seen("pa", 1);
      expect(merged()).toEqual([{ person_id: "px", version: 1 }]);
      seen("px", 1);
      seen("pa", 2);
      expect(merged()).toEqual([{ person_id: "px", version: 2 }]);
      seen("px", 3);
      expect(merged()).toEqual([{ person_id: "px", version: 3 }]);
    }));

  it("carries the newer I'm in when two asked records are joined", () =>
    inServer((sql) => {
      seed(sql);
      const tapped = (id: string, who: string, at: number) =>
        sql.exec(
          "UPDATE sub_ask_people SET tapped_at = ? WHERE ask_id = ? AND person_id = ?",
          at,
          id,
          who,
        );
      for (const [id, kept, dropped] of [
        ["k1", null, 5],
        ["k2", 9, 5],
      ] as const) {
        ask(sql, id, "pb");
        asked(sql, id, "pa", "taken");
        asked(sql, id, "px", "taken");
        if (kept) tapped(id, "pa", kept);
        tapped(id, "px", dropped);
      }
      act(sql, manager, {
        action: "player-join",
        keepId: "pa",
        dropId: "px",
      });
      expect(
        rows(
          sql,
          "SELECT ask_id, tapped_at FROM sub_ask_people ORDER BY ask_id",
        ),
      ).toEqual([
        { ask_id: "k1", tapped_at: 5 },
        { ask_id: "k2", tapped_at: 9 },
      ]);
    }));

  describe("a refused number", () => {
    const meta = (
      sql: Sql,
      who: string,
      refused: number | null,
      role: string | null,
    ) =>
      sql.exec(
        "INSERT INTO person_phone_meta (person_id, set_role, refused_at) VALUES (?, ?, ?)",
        who,
        role,
        refused,
      );
    const state = (sql: Sql) => ({
      phones: rows(sql, "SELECT person_id, phone FROM person_phones"),
      meta: rows(
        sql,
        "SELECT person_id, set_role, refused_at FROM person_phone_meta ORDER BY person_id",
      ),
    });

    it("keeps the refusal and drops the player's number when the account refused", () =>
      inServer((sql) => {
        seed(sql);
        phone(sql, "px", "+15550101", "pb");
        meta(sql, "px", null, "captain");
        meta(sql, "pa", 5, null);
        const before = state(sql);
        act(sql, manager, merge());
        expect(state(sql)).toEqual({
          phones: [],
          meta: [{ person_id: "px", set_role: null, refused_at: 5 }],
        });
        act(sql, manager, unlink);
        expect(state(sql)).toEqual(before);
      }));

    it("keeps the refusal when the player's side had none and no meta row", () =>
      inServer((sql) => {
        seed(sql);
        phone(sql, "px", "+15550101", "pb");
        meta(sql, "pa", 5, null);
        const before = state(sql);
        act(sql, manager, merge());
        expect(state(sql)).toEqual({
          phones: [],
          meta: [{ person_id: "px", set_role: null, refused_at: 5 }],
        });
        act(sql, manager, unlink);
        expect(state(sql)).toEqual(before);
      }));

    it("Unlink after a refusal made while merged gives neither side a number and both the refusal", () =>
      inServer((sql) => {
        seed(sql);
        phone(sql, "px", "+15550101", "pb");
        meta(sql, "px", null, "captain");
        phone(sql, "pa", "+15550100", "pa");
        meta(sql, "pa", null, "self");
        act(sql, manager, merge());
        setPhone(sql, "px", "px", "", 9_999_999_999, {
          roles: { captainRoleId: "c", alternateRoleId: "a" },
        });
        act(sql, manager, unlink);
        expect(state(sql).phones).toEqual([]);
        expect(
          rows(
            sql,
            "SELECT person_id, refused_at IS NOT NULL AS refused FROM person_phone_meta ORDER BY person_id",
          ),
        ).toEqual([
          { person_id: "pa", refused: 1 },
          { person_id: "px", refused: 1 },
        ]);
      }));

    it("keeps the player's refusal and drops the account's number", () =>
      inServer((sql) => {
        seed(sql);
        phone(sql, "pa", "+15550100", "pa");
        meta(sql, "pa", null, "self");
        meta(sql, "px", 7, null);
        const before = state(sql);
        act(sql, manager, merge());
        expect(state(sql)).toEqual({
          phones: [],
          meta: [{ person_id: "px", set_role: null, refused_at: 7 }],
        });
        act(sql, manager, unlink);
        expect(state(sql)).toEqual(before);
      }));
  });

  it("Unlink gives the retired person's rows back", () =>
    inServer((sql) => {
      seed(sql);
      DUTY(sql, "pa", "beer");
      held(sql, "g1", "beer", "pa", "pa");
      held(sql, "g1", "water", "pb", "pa");
      sub(sql, "blue", "pa", "pb", 1);
      sub(sql, "red", "pb", "pa", 2);
      ask(sql, "k1", "pa");
      asked(sql, "k1", "pa");
      phone(sql, "pa", "+15550100", "pb");
      phone(sql, "pb", "+15550102", "pa");
      pref(sql, "pa", "any");
      const before = snapshot(sql);
      act(sql, manager, merge());
      expect(snapshot(sql)).not.toEqual(before);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    }));

  it.each([
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 0],
    [1, 1, 1],
  ])(
    "keeps Discord messages off when either record had them off (%i, %i)",
    (mine, theirs, kept) =>
      inServer((sql) => {
        seed(sql);
        pref(sql, "px", "off");
        pref(sql, "pa", "any");
        const set = (who: string, on: number) =>
          sql.exec(
            "UPDATE player_prefs SET discord_messages = ? WHERE person_id = ?",
            on,
            who,
          );
        set("px", mine);
        set("pa", theirs);
        const before = snapshot(sql);
        act(sql, manager, merge());
        expect(
          rows(
            sql,
            "SELECT person_id, sub_requests, discord_messages FROM player_prefs",
          ),
        ).toEqual([
          { person_id: "px", sub_requests: "off", discord_messages: kept },
        ]);
        act(sql, manager, unlink);
        expect(snapshot(sql)).toEqual(before);
      }),
  );

  it("leaves a duty held by both people in one game with the survivor holding both", () =>
    inServer((sql) => {
      seed(sql);
      held(sql, "g1", "beer", "px", "rotation");
      held(sql, "g1", "water", "pa", "rotation");
      act(sql, manager, merge());
      expect(
        rows(sql, "SELECT duty, person_id FROM game_duties ORDER BY duty"),
      ).toEqual([
        { duty: "beer", person_id: "px" },
        { duty: "water", person_id: "px" },
      ]);
    }));

  it("remaps a person in set_by and in a pass list, and keeps the markers", () =>
    inServer((sql) => {
      seed(sql);
      held(sql, "g1", "beer", "pb", "pa");
      held(sql, "g1", "water", "pb", "rotation");
      held(sql, "g1", "snacks", null as unknown as string, "pass:pa,pb");
      held(sql, "g1", "pucks", null as unknown as string, "pass:~pa,~pb");
      held(sql, "g1", "laundry", null as unknown as string, "pass:px,pa");
      const before = snapshot(sql);
      act(sql, manager, merge());
      expect(
        rows(sql, "SELECT duty, set_by FROM game_duties ORDER BY duty"),
      ).toEqual([
        { duty: "beer", set_by: "px" },
        { duty: "laundry", set_by: "pass:px" },
        { duty: "pucks", set_by: "pass:~px,~pb" },
        { duty: "snacks", set_by: "pass:px,pb" },
        { duty: "water", set_by: "rotation" },
      ]);
      act(sql, manager, unlink);
      expect(snapshot(sql)).toEqual(before);
    }));

  it("a sub ask the retired person was being asked in is still answerable by the survivor", () =>
    inServer((sql) => {
      seed(sql);
      ask(sql, "k1", "pb");
      asked(sql, "k1", "pa");
      sql.exec(
        "UPDATE sub_ask_people SET asked_at = 1 WHERE ask_id = 'k1' AND person_id = 'pa'",
      );
      sql.exec(
        "UPDATE games SET starts_at = 200000, ends_at = 207200 WHERE id = 'g1'",
      );
      act(sql, manager, merge());
      expect(
        rows(
          sql,
          "SELECT state FROM sub_ask_people WHERE ask_id = 'k1' AND person_id = 'px' AND state = 'asked'",
        ),
      ).toHaveLength(1);
      expect(
        replyAsk(sql, "k1", "px", "accept", 2, {
          timeZone: "America/Los_Angeles",
          team: { quietStart: "22:00", quietEnd: "08:00" },
        }),
      ).toEqual({ state: "subbing" });
      expect(
        rows(
          sql,
          "SELECT state FROM sub_ask_people WHERE ask_id = 'k1' AND person_id = 'px'",
        ),
      ).toEqual([{ state: "accepted" }]);
    }));

  it("Unlink names the Player app rows it could not restore in words", () =>
    inServer((sql) => {
      seed(sql);
      DUTY(sql, "pa", "beer");
      sub(sql, "red", "pa", "pb", 1);
      phone(sql, "pa", "+15550100", "pa");
      pref(sql, "pa", "any");
      act(sql, manager, merge());
      sql.exec("DELETE FROM duty_optins");
      sql.exec("DELETE FROM team_subs");
      sql.exec("DELETE FROM person_phones");
      sql.exec("DELETE FROM player_prefs");
      expect(act(sql, manager, unlink)).toMatchObject({
        message:
          "1 duty, 1 sub, 2 phone numbers and 1 preference were not restored.",
      });
    }));
});

describe("every table that names a person", () => {
  /** Stays where it is, and why. */
  const STAYS: Record<string, string> = {
    "profiles.person_id": "the merge repoints the profile itself",
    "profiles.discord_id": "the account keeps its Discord id",
    "announcement_dismissals.discord_id":
      "the Discord account keeps its own dismissed announcements",
    "member_sync_seen.discord_id": "Discord id: transient member pass list",
    "sub_ask_claims.discord_id": "Discord id: the account's own press",
    "hone_rating_hours.discord_id":
      "Discord id: the account's own presses in an hour",
    "sub_ask_counts.discord_id": "Discord id: the account's own daily count",
    "people.merged_into": "the tombstone's own pointer",
    "player_merges.from_person": "the merge's own record",
    "player_merges.to_person": "the merge's own record",
    "player_merges.discord_id": "the merge's own record",
    "attendance.recorded_by": "Discord id of who recorded it",
    "attendance.resolved_by": "Discord id of who resolved it",
    "game_awards.set_by": "Discord id of who set it",
    "games.roll_call_confirmed_by": "Discord id of who confirmed the roll call",
    "team_audit.person_id":
      "the audit trail names the person it was written for",
    "review_flags.subject":
      "a flag on the old person does not apply to the player, and returns with the account",
    "suspensions.replaced_by": "a suspension id",
    "discipline_events.person_id":
      "derived from the penalties: a merge evaluates both people again",
    "league_review.subject": "a league player or team reference",
    "hone_ratings.subject":
      "the play, step or lineup a rating is about, by game and sweater",
    "posts.subject": "the game or team a post is about",
    "team_audit.subject": "the kind of change",
    "module_audit.subject": "the kind of change",
    "lineup_ratings.person_id":
      "hidden model rows are rebuilt from the re-keyed games; none is ever copied into the merge record",
    "lineup_pairs.person_id":
      "hidden model rows are rebuilt, as lineup_ratings",
    "lineup_pairs.partner_id":
      "hidden model rows are rebuilt, as lineup_ratings",
    "lineup_excluded.person_id":
      "a forgotten person stays forgotten; the store excludes the survivor itself",
    "lineup_excluded_via.person_id":
      "the survivor of a merge; the store sets and clears it itself",
    "lineup_excluded_via.via":
      "a forgotten person merged in; the store sets and clears it itself",
    "ca_thread_members.user_id": "Discord id",
    "dm_channels.user_id": "Discord id",
    "person_messages.user_id":
      "Discord id: the game day message sent to that account",
    "events.user_id": "Discord id: sharpening",
    "notices.user_id": "Discord id: queued messages",
    "offer_messages.user_id": "Discord id: sharpening",
    "offer_tokens.user_id": "Discord id: sharpening",
    "pending_bookings.user_id": "Discord id: sharpening",
    "pending_completions.user_id": "Discord id: sharpening",
    "pending_notes.user_id": "Discord id: a note held for one hour",
    "requests.user_id": "Discord id: sharpening",
    "tour_progress.discord_id": "Discord id: the account's own tours",
    "reservations.user_id": "Discord id: sharpening",
    "settled_notices.user_id": "Discord id: sharpening",
    "sharpen_offers.user_id": "Discord id: sharpening",
    "walkins.user_id": "Discord id: sharpening",
    "sp_going.user_id": "Discord id: Stick and Puck picks",
    "game_changes.actor_id": "Discord id of who made the change",
    "ring_adjustments.actor_id": "Discord id of who made the change",
    "ring_history.actor_id": "Discord id of who made the change",
    "usage_log.actor_id": "Discord id of who made the change",
    "team_audit.actor_id": "Discord id of who made the change",
    "held_forms.user_id": "a Discord id, for one day",
    "module_audit.actor_id": "Discord id of who made the change",
    "player_merges.actor_id": "Discord id of who made the change",
  };
  /** A column of "whoever did it": a Discord id, kept as written. */
  const ACTOR = /(^|_)by$/;
  const NAMED =
    /^(person_id|subject_id|sender_person|subject|user_id|discord_id|actor_id|claimed_by|vacated_by|from_person|to_person|merged_into)$/;

  it("is moved by a merge or stays with a reason", () =>
    inServer((sql) => {
      const found = new Set<string>();
      for (const { name } of rows(
        sql,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
      )) {
        for (const c of rows(
          sql,
          `SELECT name FROM pragma_table_info('${name}')`,
        ))
          if (NAMED.test(String(c.name)) || ACTOR.test(String(c.name)))
            found.add(`${name}.${c.name}`);
        for (const fk of rows(
          sql,
          `SELECT "from" AS col FROM pragma_foreign_key_list('${name}') WHERE "table" = 'people'`,
        ))
          found.add(`${name}.${fk.col}`);
      }
      const unclassified = [...found]
        .filter(
          (column) =>
            !MERGED_COLUMNS.includes(column) &&
            !(column in STAYS) &&
            !(
              ACTOR.test(column.split(".")[1] ?? "") &&
              !NAMED.test(column.split(".")[1] ?? "")
            ),
        )
        .sort();
      expect(unclassified).toEqual([]);
      // Neither list names a column that is gone.
      expect(
        [...MERGED_COLUMNS, ...Object.keys(STAYS)].filter(
          (column) =>
            !found.has(column) && column !== "rosters.published_slots",
        ),
      ).toEqual([]);
    }));
});

const actor = (id: string, roles: string[]): Actor => ({
  id,
  name: "Skater",
  roles,
  permissions: "0",
});
const boss = actor(MANAGER, [MANAGER_ROLE]);
async function liveServer() {
  await runInDurableObject(workshop(), (_, state) => {
    seed(state.storage.sql);
    state.storage.sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('blue', ?, 'test', 0)",
      BLUE_ROLE,
    );
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("settings", {
      ...(state.storage.kv.get<object>("settings") ?? {}),
      managerRoleIds: [MANAGER_ROLE],
    });
  });
  vi.setSystemTime(Date.now() + 61_000);
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    const member = url.match(/\/members\/(\d+)$/)?.[1];
    if (member)
      return Response.json({
        roles: member === MANAGER ? [MANAGER_ROLE] : [],
        user: { id: member, username: "Skater" },
      });
    if (url.endsWith("/roles"))
      return Response.json(
        [MANAGER_ROLE, BLUE_ROLE].map((id) => ({
          id,
          name: "r",
          permissions: "0",
        })),
      );
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected network request in test");
  });
}
async function teamsState(...states: boolean[]) {
  for (const on of states)
    expect(
      await failure((w) =>
        w.mutate(admin, guildId, {
          requestId: crypto.randomUUID(),
          action: "module-state",
          module: "team",
          on,
        }),
      ),
    ).toBe("");
}
const live = <T>(read: (sql: Sql) => T) =>
  runInDurableObject(workshop(), (_, state) => read(state.storage.sql));

describe("the team action route", () => {
  it("keeps a dismissed announcement with its Discord account through merge and unlink", async () => {
    await liveServer();
    await teamsState(true);
    const id = crypto.randomUUID();
    await live((sql) => {
      changeAnnouncement(
        sql,
        { teamId: "blue", gameId: "g1", personId: "px" },
        { action: "announcement-add", id, text: "Use the side door." },
        NOW,
      );
    });
    const viewer = actor(userId, [BLUE_ROLE]);
    const teammate = actor(OTHER, [BLUE_ROLE]);
    expect(
      await workshop().dismissAnnouncement(viewer, {
        team: "blue",
        gameId: "g1",
        announcementId: id,
        expectedVersion: 1,
      }),
    ).toEqual({ result: { dismissed: true } });
    // A different account can later link to the same player.
    for (const action of [merge(), unlink, { ...merge(), discordId: OTHER }]) {
      expect(
        await workshop().submitTeam(boss, {
          requestId: crypto.randomUUID(),
          ...action,
        }),
      ).toHaveProperty("result.saved", true);
      for (const reader of [viewer, teammate]) {
        expect(
          await workshop().player(reader, "game", { id: "g1" }),
        ).toMatchObject({
          hero: { announcements: [{ id, dismissed: reader.id === userId }] },
        });
      }
    }
  });

  it("answers a duplicate delivery from the ledger and refuses a non-manager", async () => {
    await liveServer();
    await teamsState(true);
    const payload = { requestId: crypto.randomUUID(), ...merge() };
    const first = await workshop().submitTeam(boss, payload);
    expect(first).toMatchObject({
      result: { saved: true, moved: 11, dropped: 8 },
    });
    expect(await workshop().submitTeam(boss, payload)).toEqual(first);
    expect(
      await live((sql) => rows(sql, "SELECT count(*) AS n FROM player_merges")),
    ).toEqual([{ n: 1 }]);
    expect(
      await workshop().submitTeam(actor(OTHER, []), {
        requestId: crypto.randomUUID(),
        ...unlink,
      }),
    ).toEqual({ error: "Only a manager can do this." });
    const view = await workshop().teamPlayers(boss, {});
    expect(view?.players.find((p) => p.personId === "px")?.merge).toMatchObject(
      { discordId: userId },
    );
    expect(
      view?.players.find((p) => p.personId === "px")?.history[0],
    ).toMatchObject({ subject: "merge" });
  });

  it("lets one of two concurrent merges into the same player through", async () => {
    await liveServer();
    await teamsState(true);
    const results = await Promise.all([
      workshop().submitTeam(boss, {
        requestId: crypto.randomUUID(),
        ...merge(),
      }),
      workshop().submitTeam(boss, {
        requestId: crypto.randomUUID(),
        ...merge(),
        discordId: OTHER,
      }),
      workshop().submitTeam(boss, {
        requestId: crypto.randomUUID(),
        ...merge(),
      }),
    ]);
    expect(results.filter((r) => "result" in r)).toHaveLength(1);
    expect(
      results
        .filter((r) => "error" in r)
        .map((r) => ("error" in r ? r.error : ""))
        .sort(),
    ).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^That (player has an account|account is already merged)\.$/,
        ),
      ]),
    );
    expect(
      await live((sql) =>
        rows(sql, "SELECT count(*) AS n FROM profiles WHERE person_id = 'px'"),
      ),
    ).toEqual([{ n: 1 }]);
  });

  it("is refused with Teams off and leaves sharpening unchanged", async () => {
    await liveServer();
    await teamsOff();
    const before = await live((sql) =>
      pick(snapshot(sql), [...SHARPENING, "people", "profiles"]),
    );
    for (const payload of [merge(), unlink])
      expect(
        await workshop().submitTeam(boss, {
          requestId: crypto.randomUUID(),
          ...payload,
        }),
      ).toMatchObject({
        error: expect.any(String),
      });
    await teamsState(true, false);
    expect(
      await workshop().submitTeam(boss, {
        requestId: crypto.randomUUID(),
        ...merge(),
      }),
    ).toMatchObject({
      error: expect.any(String),
    });
    expect(
      await live((sql) =>
        pick(snapshot(sql), [...SHARPENING, "people", "profiles"]),
      ),
    ).toEqual(before);
  });
});

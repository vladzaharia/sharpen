import {
  abortAllDurableObjects,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import type { CardGame } from "../src/team/card";
import { type GameRow, onChanged } from "../src/team/games";
import { teamModule } from "../src/team/module";
import { cardPostId, planGamePosts } from "../src/team/posts";
import { ticketFacts, ticketState } from "../src/team/ticket/state";
import { dayClock, SETTLE_MS } from "../src/team/ticket/times";
import { channelId, guildId, interaction, nextId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

import { PICTURE_FILE } from "../src/pictures/spec";
import { redrawn } from "../src/team/ticket/answers";

const NOON = Date.parse("2030-01-01T20:00:00Z");
const DAY = 86_400;
const role = "100000000000000031";
const player = (n: number) => `1000000000000001${String(n).padStart(2, "0")}`;
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );
type Sent = { method: string; body: string; url: string };
let sent: Sent[] = [];
/** What Discord says to the next edits, in order; without one it takes them. */
let refusals: (() => Response)[] = [];
const say =
  (status: number, code: number, extra = {}) =>
  () =>
    Response.json({ code, message: "No", ...extra }, { status });
const edits = () => sent.filter((one) => one.method === "PATCH");
const ticketPosts = () =>
  sent.filter(
    (one) =>
      one.method === "POST" && one.url.includes(`/channels/${channelId}/`),
  );

beforeEach(() => {
  vi.setSystemTime(NOON);
  sent = [];
  refusals = [];
  outbound.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body =
      init?.body instanceof FormData
        ? String(init.body.get("payload_json"))
        : String(init?.body ?? "");
    sent.push({ method, body, url: String(input) });
    const no = method === "PATCH" ? refusals.shift()?.() : undefined;
    if (no) return no;
    return Response.json({
      id: String(input).match(/messages\/(\d+)/)?.[1] ?? nextId(),
      channel_id: channelId,
      attachments: [{ id: nextId() }],
      roles: [role],
    });
  });
});

/** A posted ticket for a game two days away with twelve players; `spots` caps the skaters. */
async function posted(spots?: number, kind = "game") {
  await inServer((core, sql) => {
    core.storage.kv.put("guild-id", guildId);
    core.storage.kv.put("settings", {
      ...core.storage.kv.get<Record<string, unknown>>("settings"),
      timeZone: "America/Los_Angeles",
      captainRoleId: "",
      alternateRoleId: "",
      team: { quietStart: "22:00", quietEnd: "08:00" },
    });
    core.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    sql.exec(
      "INSERT INTO teams (id, name, channel_id, channel_confirmed_at) VALUES ('t1', 'Blue Team', ?, 1)",
      channelId,
    );
    sql.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t1', ?, 'test', 0)",
      role,
    );
    recordVerified(core.storage, [channelId]);
    for (let n = 1; n <= 12; n++) {
      sql.exec(
        "INSERT INTO people (id, name) VALUES (?, ?)",
        `p${n}`,
        `Player ${String.fromCharCode(64 + n)}`,
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        player(n),
        `p${n}`,
        JSON.stringify([role]),
      );
    }
    const at = NOON / 1000 + 2 * DAY;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-03', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      at,
      at + 3600,
    );
    sql.exec("UPDATE games SET kind = ?", kind);
    if (spots !== undefined) {
      sql.exec(
        "INSERT OR IGNORE INTO team_game_settings (team_id) VALUES ('t1')",
      );
      sql.exec("UPDATE team_game_settings SET max_skaters = ?", spots);
    }
    planGamePosts(core, NOON / 1000);
  });
  await wake();
  expect(ticketPosts()).toHaveLength(1);
}
const wake = async () => {
  await inServer((core) => core.storage.setAlarm(Date.now()));
  await runDurableObjectAlarm(workshop());
};
const post = () =>
  inServer((_, sql) =>
    sql
      .exec<{
        message_id: string | null;
        active: number;
        lost: number;
        next_attempt: number;
        generation: number;
      }>("SELECT * FROM posts WHERE id = ?", cardPostId("g1"))
      .one(),
  );
const press = async (n: number, action: string, id = nextId()) => {
  const { message_id } = await post();
  return workshop().handle(
    interaction({
      id,
      type: 3,
      data: { custom_id: `tm:game:g1:${action}` },
      member: {
        user: { id: player(n), username: "x" },
        roles: [role],
        permissions: "0",
      },
      message: { id: message_id ?? "", flags: 32768, components: [] },
    } as never),
  );
};
const later = async (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  await wake();
};

it("twelve presses at once are answered on the ticket and settle in one edit with every name", async () => {
  await posted();
  const replies = await Promise.all(
    Array.from({ length: 12 }, (_, n) => press(n + 1, "in")),
  );
  for (const reply of replies) expect(reply).toMatchObject({ type: 7 });
  await wake();
  expect(edits()).toHaveLength(0);
  await later(SETTLE_MS);
  expect(edits()).toHaveLength(1);
  expect(edits()[0]?.body).toContain("12 in");
  for (let n = 1; n <= 12; n++)
    expect(edits()[0]?.body).toContain(`Player ${String.fromCharCode(64 + n)}`);
  await later(SETTLE_MS);
  expect(edits()).toHaveLength(1);
});

it("the last spot pressed twice at once gives one In and one place on the waitlist", async () => {
  await posted(1);
  const replies = await Promise.all([press(1, "in"), press(2, "in")]);
  const said = replies.map((reply) => JSON.stringify(reply));
  expect(said.filter((one) => one.includes('"type":7,"data"'))).toHaveLength(1);
  expect(
    said.filter((one) => one.includes("You are first on the waitlist")),
  ).toHaveLength(1);
  await later(SETTLE_MS);
  expect(edits()[0]?.body).toContain("1 in");
  expect(edits()[0]?.body).toContain("1 waiting");
});

it("leaving a spot others wait for asks first, and the next player gets it at once", async () => {
  await posted(1);
  await press(1, "in");
  await press(2, "in");
  const asked = JSON.stringify(await press(1, "out"));
  expect(asked).toContain("Give up your spot? 1 is waiting");
  expect(asked).toContain("Player B gets it at once");
  await press(1, "drop:out");
  await later(SETTLE_MS);
  expect(edits().at(-1)?.body).toContain("**1 in:** Player B");
  expect(edits().at(-1)?.body).toContain("**1 out:** Player A");
});

it("the same press delivered twice is one answer", async () => {
  await posted();
  const id = nextId();
  const [first, second] = [await press(1, "in", id), await press(1, "in", id)];
  expect(second).toEqual(first);
  await later(SETTLE_MS);
  expect(edits()).toHaveLength(1);
  expect(edits()[0]?.body).toContain("**1 in:** Player A");
});

it("an old message edited too often waits by itself and then shows the newest answers", async () => {
  expectLogs("discord_delivery_retry");
  await posted();
  // The player's own games-to-answer message is edited too, and is not this one.
  const ticket = () =>
    edits().filter((one) => one.url.includes(`/channels/${channelId}/`));
  refusals = [say(429, 30046, { retry_after: 60, global: false })];
  await press(1, "in");
  await later(SETTLE_MS);
  expect(ticket()).toHaveLength(1);
  await press(2, "in");
  await later(SETTLE_MS);
  await later(120_000);
  expect(ticket()).toHaveLength(2);
  expect(ticket()[1]?.body).toContain("2 in");
  expect(await post()).toMatchObject({ active: 1, lost: 0 });
});

it("a deleted ticket comes back once; the second time the Captain can post it again", async () => {
  await posted();
  await inServer((_, sql) =>
    sql.exec(
      "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'p1', 'captain', 'test', 0)",
    ),
  );
  refusals = [say(404, 10008)];
  await press(2, "in");
  await later(SETTLE_MS);
  await wake();
  expect(ticketPosts()).toHaveLength(2);
  expect(await post()).toMatchObject({ active: 1, lost: 1 });
  // Only the first post rings the team.
  expect(
    ticketPosts().map(
      (one) => JSON.parse(one.body).allowed_mentions.roles ?? [],
    ),
  ).toEqual([[role], []]);

  refusals = [say(404, 10008)];
  await press(3, "in");
  await later(SETTLE_MS);
  await wake();
  expect(ticketPosts()).toHaveLength(2);
  expect(await post()).toMatchObject({ active: 0, lost: 2 });
  expect(
    sent.some(
      (one) =>
        one.body.includes("was deleted again. It stays away") &&
        one.body.includes("Still counted"),
    ),
  ).toBe(true);

  const again = (n: number) =>
    workshop().handleDm(
      interaction({
        id: nextId(),
        type: 3,
        guild_id: undefined,
        member: undefined,
        user: { id: player(n), username: "x" },
        data: { custom_id: `tm:dm:${guildId}:g1:post-again` },
      } as never),
    );
  await again(2);
  expect((await post()).active).toBe(0);
  await again(1);
  await wake();
  expect(ticketPosts()).toHaveLength(3);
  expect((await post()).active).toBe(1);
});

it("a restart between the answer and the edit loses nothing", async () => {
  await posted();
  await press(1, "in");
  await abortAllDurableObjects();
  await later(SETTLE_MS);
  expect(edits()).toHaveLength(1);
  expect(edits()[0]?.body).toContain("**1 in:** Player A");
});

it("two weeks after the game its message stays as it is", async () => {
  await posted();
  await later((2 * DAY + 3600 + 14 * DAY) * 1000);
  expect(await post()).toMatchObject({ active: 0 });
  expect(sent.some((one) => one.method === "DELETE")).toBe(false);
  const before = edits().length;
  await later(DAY * 1000);
  expect(edits()).toHaveLength(before);
});

/** The league's own change of a game: the row is written, then everything a change implies. */
const leagueSays = (set: { status?: string; starts_at?: number }) =>
  inServer((_, sql) => {
    const before = sql
      .exec<GameRow>("SELECT * FROM games WHERE id = 'g1'")
      .one();
    const next = { ...before, ...set };
    sql.exec(
      "UPDATE games SET status = ?, starts_at = ?, ends_at = ? WHERE id = 'g1'",
      next.status,
      next.starts_at,
      next.starts_at + 3600,
    );
    onChanged(sql, "g1", before, Math.floor(Date.now() / 1000));
  });

it.each(["postponed", "cancelled"])(
  "a %s game that gets a new date over two weeks later has its ticket again",
  async (status) => {
    await posted();
    await leagueSays({ status });
    await later(17 * DAY * 1000);
    expect(await post()).toMatchObject({ active: 0 });
    const before = edits().length;
    await leagueSays({
      status: "scheduled",
      starts_at: Math.floor(Date.now() / 1000) + 10 * DAY,
    });
    expect(await post()).toMatchObject({ active: 1 });
    await later(SETTLE_MS);
    expect(edits().length).toBeGreaterThan(before);
    expect(edits().at(-1)?.body).toContain("In or out?");
  },
);

const HOUR = 3600;
const start = () =>
  inServer(
    (_, sql) =>
      sql
        .exec<{ starts_at: number }>(
          "SELECT starts_at FROM games WHERE id = 'g1'",
        )
        .one().starts_at,
  );
const move = async (by: number) => {
  await leagueMoves((await start()) + by);
  await later(SETTLE_MS);
};
const leagueMoves = (to: number) =>
  inServer((_, sql) => {
    sql.exec(
      "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) SELECT id, ?, 'league', 'time', starts_at, ?, 'test' FROM games WHERE id = 'g1'",
      Math.floor(Date.now() / 1000),
      to,
    );
    const before = sql
      .exec<GameRow>("SELECT * FROM games WHERE id = 'g1'")
      .one();
    sql.exec(
      "UPDATE games SET starts_at = ?1, ends_at = ?1 + 3600, previous_starts_at = starts_at, moved_at = ?2 WHERE id = 'g1'",
      to,
      Math.floor(Date.now() / 1000),
    );
    onChanged(sql, "g1", before, Math.floor(Date.now() / 1000));
  });
const facts = () =>
  inServer((_, sql) => {
    const game = sql
      .exec<CardGame>("SELECT * FROM games WHERE id = 'g1'")
      .one();
    const given = ticketFacts(sql, game);
    return {
      from: given.moved?.from,
      state: ticketState(given, Date.now() / 1000),
    };
  });
const shown = () => edits().at(-1)?.body ?? "";

it("a game moved twice still says the day the ticket said before", async () => {
  await posted();
  const first = await start();
  await later(HOUR * 1000);
  await move(DAY);
  await later(HOUR * 1000);
  await move(HOUR);
  expect(await facts()).toEqual({ from: first, state: "new_date" });
  expect(shown()).toContain(`Was:** ${dayClock(first, "America/Los_Angeles")}`);
});

it("a time corrected before the ticket was posted says nothing", async () => {
  await posted();
  await later(HOUR * 1000);
  await move(HOUR);
  // As though the ticket went up only after the correction.
  await inServer((_, sql) => {
    sql.exec(
      "UPDATE posts SET publish_at = ? WHERE id = ?",
      Date.now() + 1000,
      cardPostId("g1"),
    );
  });
  expect((await facts()).from).toBeUndefined();
});

it("a game moved and moved back says nothing", async () => {
  await posted();
  await later(HOUR * 1000);
  await move(DAY);
  await move(-DAY);
  expect(await facts()).toEqual({ from: undefined, state: "announced" });
  expect(shown()).not.toContain("Was:");
});

it("a new rink after a new time keeps what the time was", async () => {
  await posted();
  const first = await start();
  await later(HOUR * 1000);
  await move(HOUR);
  await inServer((_, sql) => {
    const before = sql
      .exec<GameRow>("SELECT * FROM games WHERE id = 'g1'")
      .one();
    sql.exec("UPDATE games SET rink = 'Rink 4' WHERE id = 'g1'");
    sql.exec(
      "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES ('g1', ?, 'league', 'rink', 'Rink 2', 'Rink 4', 'test')",
      Math.floor(Date.now() / 1000) + 1,
    );
    onChanged(sql, "g1", before, Math.floor(Date.now() / 1000));
  });
  await later(SETTLE_MS);
  expect(shown()).toContain(`Was:** ${dayClock(first, "America/Los_Angeles")}`);
  expect(shown()).toContain("Rink 4");
});

const rinkChanges = (from: string, to: string) =>
  inServer((_, sql) => {
    const before = sql
      .exec<GameRow>("SELECT * FROM games WHERE id = 'g1'")
      .one();
    sql.exec("UPDATE games SET rink = ? WHERE id = 'g1'", to);
    sql.exec(
      "INSERT INTO game_changes (game_id, at, source, field, before, after, actor_id) VALUES ('g1', ?, 'league', 'rink', ?, ?, 'test')",
      Math.floor(Date.now() / 1000),
      from,
      to,
    );
    onChanged(sql, "g1", before, Math.floor(Date.now() / 1000));
  });

it("a moved game says that it moved, to when and from when", async () => {
  await posted();
  const first = await start();
  await later(HOUR * 1000);
  await move(HOUR);
  expect(shown()).toContain("Moved to ");
  expect(shown()).toContain("Who was in is still in");
  expect(shown()).toContain(`Was:** ${dayClock(first, "America/Los_Angeles")}`);
  expect(shown()).not.toContain("In or out?");
  expect(shown()).not.toMatch(/Moved to [^"\\]*, Rink/);
  expect(shown().indexOf("Was:**")).toBeLessThan(shown().indexOf("Puck drop"));
});

it("a new rink is named in the first line, and the old one under it", async () => {
  await posted();
  await later(HOUR * 1000);
  await rinkChanges("Rink 2", "Rink 4");
  await later(SETTLE_MS);
  expect(shown()).toContain("Moved to Rink 4: ");
  expect(shown()).toContain("Was:** Rink 2");
});

it("an answer does not keep a picture that says the old rink", () => {
  const picture = (description: string, url: string) => ({
    components: [{ type: 12, items: [{ media: { url }, description }] }],
  });
  const next = {
    flags: 32768,
    ...picture("Rink 4", `attachment://${PICTURE_FILE}`),
  } as never;
  const kept = "https://cdn.discordapp.com/ticket.png";
  expect(JSON.stringify(redrawn(next, picture("Rink 4", kept)))).toContain(
    kept,
  );
  expect(JSON.stringify(redrawn(next, picture("Rink 2", kept)))).not.toContain(
    kept,
  );
});

it("a full game that just moved still says every spot is taken", async () => {
  await posted(1);
  await press(1, "in");
  await later(HOUR * 1000);
  await move(HOUR);
  expect((await facts()).state).toBe("moved_time");
  expect(shown()).toContain("Every spot is taken");
});

it("answers that keep coming hold the edit back for 15 seconds at most", async () => {
  await posted();
  await press(1, "in");
  for (let n = 2; n <= 5; n++) {
    await later(3000);
    await press(n, "in");
  }
  expect(edits()).toHaveLength(0);
  await later(3000);
  expect(edits()).toHaveLength(1);
});

it("a note typed with Out is stored when the spot is given up", async () => {
  await posted(1);
  await press(1, "in");
  await press(2, "in");
  const asked = JSON.stringify(
    await workshop().handle(
      interaction({
        id: nextId(),
        type: 5,
        data: {
          custom_id: "tm:game:g1:note-submit",
          components: [
            { type: 18, component: { custom_id: "answer", values: ["out"] } },
            { type: 18, component: { custom_id: "note", value: "Flu" } },
          ],
        },
        member: {
          user: { id: player(1), username: "x" },
          roles: [role],
          permissions: "0",
        },
      } as never),
    ),
  );
  expect(asked).toContain("Give up your spot? 1 is waiting");
  expect(asked).not.toContain("Flu");
  await press(1, "drop:out");
  expect(
    await inServer((_, sql) =>
      sql
        .exec(
          "SELECT status, note FROM availability WHERE game_id = 'g1' AND person_id = 'p1'",
        )
        .one(),
    ),
  ).toEqual({ status: "out", note: "Flu" });
});

it("Post it again says a game long over is played", async () => {
  await posted();
  await inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_rank_overrides (team_id, person_id, rank, set_by, set_at) VALUES ('t1', 'p1', 'captain', 'test', 0)",
    );
    sql.exec("UPDATE posts SET active = 0, lost = 2");
  });
  vi.setSystemTime(NOON + 17 * DAY * 1000);
  const reply = await workshop().handleDm(
    interaction({
      id: nextId(),
      type: 3,
      guild_id: undefined,
      member: undefined,
      user: { id: player(1), username: "x" },
      data: { custom_id: `tm:dm:${guildId}:g1:post-again` },
    } as never),
  );
  expect(JSON.stringify(reply)).toContain("That game is played");
  expect(await post()).toMatchObject({ active: 0 });
});

it("what a ticket reads is found by an index", async () => {
  await posted();
  const plans = await inServer((_, sql) =>
    [
      "SELECT MAX(at) FROM game_changes WHERE game_id = 'g1' AND field = 'rink'",
      "SELECT 1 FROM sub_asks WHERE game_id = 'g1'",
    ].map((query) =>
      JSON.stringify(sql.exec(`EXPLAIN QUERY PLAN ${query}`).toArray()),
    ),
  );
  for (const plan of plans) expect(plan).toContain("INDEX");
});

it("a practice is posted without ringing the team", async () => {
  await posted(undefined, "practice");
  expect(
    JSON.parse(ticketPosts()[0]!.body).allowed_mentions.roles ?? [],
  ).toEqual([]);
});

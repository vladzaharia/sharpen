import {
  abortAllDurableObjects,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { teamModule } from "../src/team/module";
import { planGamePosts } from "../src/team/posts";
import { channelId, guildId, nextId, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NOON = Date.parse("2030-01-01T20:00:00Z");
const role = "100000000000000031";
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );
type Sent = { method: string; url: string; id: string; body: string };
let sent: Sent[] = [];
let down = false;
/** Discord refuses a new message for good. */
let refused = false;
const posts = () => sent.filter((one) => one.method === "POST");
const edits = (id: string) =>
  sent.filter((one) => one.method === "PATCH" && one.id === id);

beforeEach(() => {
  vi.setSystemTime(NOON);
  sent = [];
  down = false;
  refused = false;
  outbound.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = String(input);
    const body =
      init?.body instanceof FormData
        ? String(init.body.get("payload_json"))
        : String(init?.body ?? "");
    if (down && method === "POST")
      return Response.json({ code: 0, message: "No" }, { status: 500 });
    if (refused && method === "POST" && url.includes(`/channels/${channelId}/`))
      return Response.json(
        { code: 50013, message: "Missing Permissions" },
        { status: 403 },
      );
    const id = url.match(/messages\/(\d+)/)?.[1] ?? nextId();
    if (url.includes(`/channels/${channelId}/`))
      sent.push({ method, url, id, body });
    return Response.json({
      id,
      channel_id: channelId,
      // Discord names no file of a message that shows it in its parts.
      attachments: [],
      roles: [role],
    });
  });
});

/** Noon in Los Angeles on January `day`, 2030, plus `hours`. */
const at = (day: number, hours = 0) =>
  Date.parse(`2030-01-0${day}T20:00:00Z`) + hours * 3_600_000;
const EVENING = 9.5;

/** A posted ticket for a game on January 3, `hours` after noon. */
async function posted(hours = EVENING) {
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
    const starts = at(3, hours) / 1000;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-03', '21:30', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      starts,
      starts + 3600,
    );
    // Nobody has answered: a team that needs no one has no hole.
    sql.exec(
      "INSERT OR IGNORE INTO team_game_settings (team_id) VALUES ('t1')",
    );
    sql.exec("UPDATE team_game_settings SET min_dressed = 0, goalies = 0");
    planGamePosts(core, NOON / 1000);
  });
  await wake();
  expect(posts()).toHaveLength(1);
  return posts()[0]?.id as string;
}
const wake = async () => {
  await inServer((core) => core.storage.setAlarm(Date.now()));
  await runDurableObjectAlarm(workshop());
};
const wakeAt = async (time: number) => {
  vi.setSystemTime(time);
  await wake();
  await wake();
};
/** The one line the first ticket shrank to leads to `to`. */
const shrunkTo = (first: string, to: string) => {
  const line = edits(first).at(-1)?.body ?? "";
  expect(line).toContain(`/${channelId}/${to}`);
  expect(line).toContain("Tonight");
  expect(line).not.toContain("attachment://");
};

it("posts a silent second ticket at noon and then shrinks the first", async () => {
  const first = await posted();
  await wakeAt(at(3) - 60_000);
  expect(posts()).toHaveLength(1);
  await wakeAt(at(3));
  expect(posts()).toHaveLength(2);
  const second = posts()[1] as Sent;
  expect(JSON.parse(second.body).flags & 4096).toBe(4096);
  expect(JSON.parse(second.body).allowed_mentions).toEqual({ parse: [] });
  expect(second.body).toContain("Tonight, 9:30 PM vs Wolves");
  shrunkTo(first, second.id);
  await wake();
  expect(posts()).toHaveLength(2);
});

it("posts it the evening before a game before 3 PM", async () => {
  const first = await posted(0);
  await wakeAt(at(2, 6) - 60_000);
  expect(posts()).toHaveLength(1);
  await wakeAt(at(2, 6));
  expect(posts()).toHaveLength(2);
  expect(posts()[1]?.body).toContain("Tomorrow, 12:00 PM vs Wolves");
  shrunkTo(first, posts()[1]?.id as string);
});

it("posts it when the lines go out before noon", async () => {
  const first = await posted();
  vi.setSystemTime(at(3, -3));
  await inServer((_, sql) => {
    sql.exec(
      "INSERT INTO rosters (game_id, state, published_at, published_slots, published_revision, updated_at) VALUES ('g1', 'published', ?, '[]', 0, 0)",
      at(3, -3) / 1000,
    );
  });
  await wake();
  await wake();
  expect(posts()).toHaveLength(2);
  shrunkTo(first, posts()[1]?.id as string);
});

it("waits for the morning when the lines go out after midnight", async () => {
  const first = await posted();
  vi.setSystemTime(at(3, -11));
  await inServer((_, sql) => {
    sql.exec(
      "INSERT INTO rosters (game_id, state, published_at, published_slots, published_revision, updated_at) VALUES ('g1', 'published', ?, '[]', 0, 0)",
      at(3, -11) / 1000,
    );
  });
  await wake();
  await wake();
  expect(posts()).toHaveLength(1);
  // Until then the first ticket is still the one that says who is in.
  const before = edits(first).length;
  await inServer((_, sql) => {
    sql.exec("INSERT INTO people (id, name) VALUES ('p1', 'Rae')");
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g1', 'p1', 'in', 'card', 'p1', 1, 1)",
    );
    sql.exec("UPDATE posts SET revision = revision + 1, next_attempt = 0");
  });
  await wakeAt(at(3, -10));
  expect(edits(first).length).toBeGreaterThan(before);
  await wakeAt(at(3, -4));
  await wake();
  expect(posts()).toHaveLength(2);
  shrunkTo(first, posts()[1]?.id as string);
});

it("leaves the first alone until the second has an id, also after a restart", async () => {
  expectLogs("discord_delivery_retry");
  const first = await posted();
  down = true;
  await wakeAt(at(3));
  expect(posts()).toHaveLength(1);
  expect(edits(first)).toHaveLength(0);
  await abortAllDurableObjects();
  down = false;
  await wakeAt(at(3, 1));
  expect(posts()).toHaveLength(2);
  shrunkTo(first, posts()[1]?.id as string);
});

it("keeps the first ticket alive when the second can never be sent", async () => {
  expectLogs("picture_refused", "post_unavailable");
  const first = await posted();
  refused = true;
  await wakeAt(at(3));
  await wake();
  await inServer((_, sql) => {
    sql.exec("UPDATE games SET status = 'cancelled' WHERE id = 'g1'");
    sql.exec("UPDATE posts SET revision = revision + 1, next_attempt = 0");
  });
  await wakeAt(at(3, 1));
  await wake();
  expect(posts()).toHaveLength(1);
  expect(edits(first).at(-1)?.body).toMatch(/cancel/i);
});

it("posts none for a game moved out of today, and one on its new day", async () => {
  const first = await posted();
  await wakeAt(at(3));
  const second = posts()[1]?.id as string;
  await inServer((core, sql) => {
    sql.exec(
      "UPDATE games SET starts_at = ?, ends_at = ?, local_date = '2030-01-05' WHERE id = 'g1'",
      at(5, EVENING) / 1000,
      at(5, EVENING) / 1000 + 3600,
    );
    core.storage.sql.exec("UPDATE posts SET revision = revision + 1");
  });
  await wakeAt(at(3, 1));
  expect(posts()).toHaveLength(2);
  expect(edits(second).at(-1)?.body).not.toContain("Tonight, ");
  expect(edits(first).at(-1)?.body).toContain("Sat 9:30 PM");
  expect(edits(first).at(-1)?.body).toContain(second);
  await wakeAt(at(5));
  expect(posts()).toHaveLength(3);
  const third = posts()[2]?.id as string;
  shrunkTo(first, third);
  shrunkTo(second, third);
});

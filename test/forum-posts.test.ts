import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  channelFits,
  hasForumPermissions,
  lackingPermissions,
} from "../src/channel-permissions";
import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import {
  SEND_IN_THREADS,
  SEND_MESSAGES,
  VIEW_CHANNEL,
} from "../src/install-permissions.ts";
import { teamModule } from "../src/team/module";
import { cardPostId, planGamePosts } from "../src/team/posts";
import { noteForums } from "../src/team/ticket/room";
import { channelId as forum, guildId, nextId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const NOON = Date.parse("2030-01-01T20:00:00Z");
const START = NOON / 1000 + 2 * 86_400;
const text = "100000000000000077";
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

type Sent = {
  method: string;
  path: string;
  body: Record<string, unknown> & { name?: string; message?: object };
};
let sent: Sent[] = [];
/** The code Discord refuses the next message edit with. */
let refuse: number | undefined;
let posts: string[] = [];
/** The forum wants a tag on every post. */
let requireTag = false;
/** The bot may not take a post out of the archive. */
let shut = false;
let tags: { id: string; name: string }[] = [];

beforeEach(() => {
  vi.setSystemTime(NOON);
  sent = [];
  posts = [];
  tags = [];
  refuse = undefined;
  requireTag = false;
  shut = false;
  outbound.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = new URL(String(input)).pathname.replace("/api/v10", "");
    const raw =
      init?.body instanceof FormData
        ? String(init.body.get("payload_json"))
        : String(init?.body ?? "{}");
    const body = JSON.parse(raw) as Sent["body"];
    sent.push({ method, path, body });
    if (method === "PATCH" && refuse && path.includes("/messages/")) {
      const code = refuse;
      refuse = undefined;
      return Response.json(
        { code, message: "No" },
        { status: code === 10008 ? 404 : 400 },
      );
    }
    if (shut && body.archived === false)
      return Response.json({ code: 50013, message: "No" }, { status: 403 });
    if (path === `/channels/${forum}/threads`) {
      if (requireTag && !(body.applied_tags as string[]).length)
        return Response.json({ code: 40067, message: "Tag" }, { status: 400 });
      const id = nextId();
      posts.push(id);
      return Response.json({
        id,
        message: { attachments: [{ id: nextId() }] },
      });
    }
    if (path === `/channels/${forum}`) {
      if (method === "PATCH")
        tags = (body.available_tags as { name: string }[]).map((tag) => ({
          ...tag,
          id: nextId(),
        }));
      return Response.json({
        available_tags: tags,
        flags: requireTag ? 16 : 0,
      });
    }
    return Response.json({
      id: path.match(/messages\/(\d+)/)?.[1] ?? nextId(),
      channel_id: path.split("/")[2],
      attachments: [{ id: nextId() }],
    });
  });
});

const wake = async () => {
  await inServer((core) => core.storage.setAlarm(Date.now()));
  await runDurableObjectAlarm(workshop());
};
const card = () =>
  inServer((_, sql) =>
    sql
      .exec<{ channel_id: string; message_id: string | null; active: number }>(
        "SELECT channel_id, message_id, active FROM posts WHERE id = ?",
        cardPostId("g1"),
      )
      .one(),
  );
/** Writes to the game, then sends what that changed. */
const change = async (query: string, ...values: (string | number)[]) => {
  await inServer((_, sql) => {
    if (query) sql.exec(query, ...values);
    sql.exec(
      "UPDATE posts SET revision = revision + 1, next_attempt = 0 WHERE id = ?",
      cardPostId("g1"),
    );
  });
  await wake();
};
const names = () =>
  sent.flatMap((one) =>
    one.method === "PATCH" && one.body.name ? [one.body.name] : [],
  );

async function posted() {
  await inServer((core, sql) => {
    core.storage.kv.put("guild-id", guildId);
    core.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    sql.exec(
      "INSERT INTO teams (id, name, channel_id, channel_confirmed_at) VALUES ('t1', 'Blue Team', ?, 1)",
      forum,
    );
    recordVerified(core.storage, [forum]);
    noteForums(core.storage, [{ id: forum, type: 15 }]);
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES ('g1', 't1', ?, ?, 'America/Los_Angeles', '2030-01-03', '12:00', 'Northshore', 'manual', 'scheduled', 0, 0)`,
      START,
      START + 3600,
    );
    planGamePosts(core, NOON / 1000);
  });
  await Promise.all([wake(), wake()]);
}

it("opens one post for a game, named plain, and edits its first message", async () => {
  await posted();
  const opened = sent.filter((one) => one.path.endsWith("/threads"));
  expect(opened).toHaveLength(1);
  expect(opened[0]?.body.name).toBe("Thu 12:00 PM vs Northshore");
  expect(opened[0]?.body.applied_tags).toHaveLength(1);
  expect(opened[0]?.body.message).toMatchObject({
    allowed_mentions: { parse: [] },
  });
  expect(await card()).toEqual({
    channel_id: posts[0],
    message_id: posts[0],
    active: 1,
  });
  await change("UPDATE games SET opponent = 'Wolves'");
  expect(
    sent.some(
      (one) =>
        one.method === "PATCH" &&
        one.path === `/channels/${posts[0]}/messages/${posts[0]}`,
    ),
  ).toBe(true);
});

it("renames twice in ten minutes and sends the third name once, later", async () => {
  await posted();
  const move = "UPDATE games SET starts_at = ?, ends_at = ? + 3600";
  for (const hours of [1, 2, 3])
    await change(move, START + hours * 3600, START + hours * 3600);
  expect(names()).toEqual([
    "Thu 1:00 PM vs Northshore",
    "Thu 2:00 PM vs Northshore",
  ]);
  vi.setSystemTime(Date.now() + 601_000);
  await wake();
  await wake();
  await wake();
  expect(names().slice(2)).toEqual(["Thu 3:00 PM vs Northshore"]);
});

it("names the score on the post when the game is over", async () => {
  await posted();
  vi.setSystemTime((START + 7200) * 1000);
  await change(
    "UPDATE games SET status = 'final', goals_for = 4, goals_against = 2",
  );
  expect(names()).toEqual(["Won 4–2 vs Northshore"]);
});

it.each([160005, 10003, 10008])(
  "opens a new post once when the old one refuses with %i",
  async (code) => {
    await posted();
    refuse = code;
    await change("UPDATE games SET opponent = 'Wolves'");
    await wake();
    expect(posts).toHaveLength(2);
    expect(await card()).toEqual({
      channel_id: posts[1],
      message_id: posts[1],
      active: 1,
    });
  },
);

it("takes its post out again when a quiet week put it away", async () => {
  await posted();
  for (const opponent of ["Wolves", "Northshore"]) {
    refuse = 50083;
    await change("UPDATE games SET opponent = ?", opponent);
    await wake();
  }
  expect(posts).toHaveLength(1);
  expect(sent.filter((one) => one.body.archived === false)).toHaveLength(2);
  expect((await card()).active).toBe(1);
});

it("opens a new post when the old one cannot be taken out again", async () => {
  await posted();
  shut = true;
  refuse = 50083;
  await change("UPDATE games SET opponent = 'Wolves'");
  await wake();
  expect(posts).toHaveLength(2);
});

it("puts a plain tag on a post where the forum takes none without one", async () => {
  requireTag = true;
  await posted();
  expect(posts).toHaveLength(1);
  expect(
    sent.filter((one) => one.path.endsWith("/threads")).at(-1)?.body
      .applied_tags,
  ).toEqual(
    ["Needs a goalie", "Game"].map(
      (name) => tags.find((tag) => tag.name === name)?.id,
    ),
  );
});

it("posts the ticket in the text channel at its next change after a switch back", async () => {
  await posted();
  await inServer((core, sql) => {
    sql.exec("UPDATE teams SET channel_id = ?", text);
    recordVerified(core.storage, [text]);
  });
  await change("UPDATE games SET opponent = 'Wolves'");
  await wake();
  expect(
    sent.filter(
      (one) =>
        one.method === "POST" && one.path === `/channels/${text}/messages`,
    ),
  ).toHaveLength(1);
  expect((await card()).channel_id).toBe(text);
});

describe("a forum's rights", () => {
  it("fits only where game posts go and names what is missing", () => {
    const forum = { guild_id: "g", type: 15 };
    expect(channelFits(forum, "g", "team.games")).toBe(true);
    expect(channelFits(forum, "g", "team.channel")).toBe(true);
    expect(channelFits(forum, "g", "core.announcements")).toBe(false);
    expect(lackingPermissions("team.games", VIEW_CHANNEL, true)).toEqual([
      "Create Posts",
      "Send Messages in Threads",
    ]);
    expect(hasForumPermissions(VIEW_CHANNEL | SEND_MESSAGES)).toBe(false);
    expect(
      hasForumPermissions(VIEW_CHANNEL | SEND_MESSAGES | SEND_IN_THREADS),
    ).toBe(true);
  });
});

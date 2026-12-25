import {
  abortAllDurableObjects,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core, Post } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import { TeamLogos } from "../src/core/team-logos";
import { press, text, view } from "../src/discord/parts";
import { privateMessage } from "../src/discord-ui";
import type { Env } from "../src/env";
import { SEND_MESSAGES, VIEW_CHANNEL } from "../src/install-permissions";
import {
  contrast,
  paint,
  STUB_X,
  sign,
  WIDTH,
  writable,
} from "../src/pictures/draw";
import { drawPicture, PICTURE_WIDTH, Pictures } from "../src/pictures/render";
import {
  type GameSpec,
  outgoing,
  type PictureSpec,
  pictureKey,
} from "../src/pictures/spec";
import {
  KEEP_BYTES,
  type Painter,
  picture,
  previewPicture,
} from "../src/pictures/store";
import { teamModule } from "../src/team/module";
import { planGamePosts } from "../src/team/posts";
import {
  channelId,
  due,
  guildId,
  interaction,
  nextId,
  workshop,
} from "./helpers";
import { messageViolations } from "./message-rules";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
// Noon for the club: a card does not wait for the morning.
beforeEach(() => {
  vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
});

const HEIGHT = (PICTURE_WIDTH * 3) / 5;
const inServer = <T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) =>
  runInDurableObject(workshop(), async (_, state) =>
    run({ storage: state.storage } as Core, state.storage.sql),
  );

const spec = (
  data: Partial<GameSpec["data"]> = {},
  alt = "Thu Dec 17, 9:30 PM, Ice Owls vs Northshore, Rink 2",
): GameSpec => ({
  face: "announced",
  alt,
  data: {
    us: { name: "Ice Owls", short: "IO", primary: "#14532d" },
    them: { name: "Northshore", short: "N", primary: "#7f1d1d" },
    day: "Thu",
    date: "17",
    month: "Dec",
    time: "9:30 PM",
    rink: "Rink 2",
    ...data,
  },
});

/** Size, and how opaque the first row is at the left edge and in the stub's notch. */
async function png(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const data: Uint8Array[] = [];
  for (let at = 8; at < bytes.length; at += view.getUint32(at) + 12)
    if (view.getUint32(at + 4) === 0x49444154)
      data.push(bytes.subarray(at + 8, at + 8 + view.getUint32(at)));
  const inflated = new Uint8Array(
    await new Response(
      new Blob(data as Uint8Array<ArrayBuffer>[])
        .stream()
        .pipeThrough(new DecompressionStream("deflate")),
    ).arrayBuffer(),
  );
  // Only the first row is read, so the row above it is all zero.
  const width = view.getUint32(16);
  const filter = inflated[0];
  const row = new Uint8Array(width * 4);
  for (let i = 0; i < row.length; i++) {
    const left = i >= 4 ? (row[i - 4] as number) : 0;
    row[i] =
      (inflated[i + 1] as number) +
      (filter === 1 || filter === 4 ? left : filter === 3 ? left >> 1 : 0);
  }
  return {
    width,
    height: view.getUint32(20),
    colorType: bytes[25],
    edge: row[3],
    notch: row[Math.round((STUB_X / WIDTH) * width) * 4 + 3],
  };
}

const LOGOS = {
  png: "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAL0lEQVR42mM4IaBHEuK2nUgSYhi1YNSCUQtGLRi1YNSCUQtGLRi1YNSCUQuGigUA2Pe+LigHsTEAAAAASUVORK5CYII=",
  jpeg: "/9j/4AAQSkZJRgABAQAASABIAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAgACADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAAAAAAH/2Q==",
  gif: "R0lGODdhIAAgAJEAAAAAAMgQLgs9kf///yH5BAQAAAAALAAAAAAgACAAAAJHjI8Zwu0vlDywtjmtxVJXrngQmIgPiZgOSqkMa7gvLEe0DC/47ea1v2P9eCpgj2gyFpEiZZLpcTahGmmUusF+tCPuybsCNwoAOw==",
};
const decode = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const drawn = (of: PictureSpec) =>
  runInDurableObject(workshop(), (_, state) =>
    picture(
      { storage: state.storage } as Core,
      of,
      state.exports.Pictures as unknown as Painter,
    ),
  );

/** Teams on with one team per name, each with a channel and one game. */
const seed = (teams: string[] = ["Ice Owls"]) =>
  runInDurableObject(workshop(), (_, state) => {
    const sql = state.storage.sql;
    teams.forEach((name, n) => {
      sql.exec(
        "INSERT INTO teams (id, name, channel_id, channel_confirmed_at) VALUES (?, ?, ?, 1)",
        `t${n}`,
        name,
        // A channel of its own: two teams never share one.
        String(BigInt(channelId) + BigInt(n * 1000)),
      );
      sql.exec(
        "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, rink, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'America/Los_Angeles', '2030-01-02', '21:30', 'Northshore', 'Rink 2', 'manual', 'scheduled', 0, 0)",
        `g${n}`,
        `t${n}`,
        Date.parse("2030-01-03T05:30:00Z") / 1000,
        Date.parse("2030-01-03T06:30:00Z") / 1000,
      );
    });
    recordVerified(
      state.storage,
      teams.map((_, n) => String(BigInt(channelId) + BigInt(n * 1000))),
    );
    state.storage.kv.put("guild-id", guildId);
    state.storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    planGamePosts(
      { storage: state.storage } as Core,
      Math.floor(Date.now() / 1000),
    );
    sql.exec("UPDATE posts SET publish_at = 0");
  });

type Call = [string, RequestInit];
/** The message writes; the alarm's other requests are not this file's business. */
const calls = () =>
  (outbound.mock.calls as unknown as Call[]).filter(
    ([url, init]) =>
      /\/messages(\/\d+)?$/.test(String(url)) &&
      (init.method === "POST" || init.method === "PATCH"),
  );
const payload = ([, init]: Call) =>
  JSON.parse(
    String(
      init.body instanceof FormData ? init.body.get("payload_json") : init.body,
    ),
  );
const answered = () => {
  let files = 0;
  outbound.mockImplementation(async (_, init) =>
    Response.json({
      id: nextId(),
      attachments:
        init?.body instanceof FormData ? [{ id: `f${++files}` }] : [],
    }),
  );
};
/** Answers the first message write in its own way. */
const firstWrite = (reply: () => Response) => {
  const usual = outbound.getMockImplementation() as typeof fetch;
  let done = false;
  outbound.mockImplementation(async (url, init) => {
    if (done || !/\/messages$/.test(String(url)) || init?.method !== "POST")
      return usual(url, init);
    done = true;
    return reply();
  });
};
/** What the bot may do in every channel. */
const allowed = (permissions: bigint) => {
  const usual = outbound.getMockImplementation() as typeof fetch;
  outbound.mockImplementation(async (url, init) => {
    const path = String(url);
    if (init?.method !== "GET") return usual(url, init);
    if (path.endsWith("/roles"))
      return Response.json([{ id: guildId, permissions: `${permissions}` }]);
    if (path.includes("/members/")) return Response.json({ roles: [] });
    return Response.json({ id: channelId, guild_id: guildId, type: 0 });
  });
};
const posts = () =>
  inServer((_, sql) =>
    sql.exec<Post>("SELECT * FROM posts WHERE module = 'team'").toArray(),
  );
const kept = () =>
  inServer((_, sql) =>
    sql
      .exec<{ key: string }>("SELECT key FROM pictures ORDER BY used_at")
      .toArray(),
  );
const pass = async () => {
  await due();
  await runInDurableObject(workshop(), (instance) => instance.alarm());
};
/** Another change to the cards, as an answer makes one. */
const change = () =>
  inServer((_, sql) => {
    // Other words than the ones sent last.
    sql.exec("UPDATE posts SET revision = revision + 1, sent_hash = NULL");
  });

describe("colours and names the drawing is given", () => {
  const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

  it("ends for every colour and keeps what it promises", () => {
    const steps = Array.from({ length: 16 }, (_, i) => i * 17);
    const primaries = steps.flatMap((r) =>
      steps.flatMap((g) => steps.map((b) => hex((r << 16) | (g << 8) | b))),
    );
    const broken: string[] = [];
    for (const primary of [...primaries, "#000080", "#00008b", "#1a1a1e"])
      for (const secondary of [
        undefined,
        "#ffffff",
        "#000000",
        "#000080",
        "#ffc94a",
        "#7f1d1d",
      ]) {
        const p = paint({ name: "", short: "", primary, secondary });
        if (
          !(contrast(p.deep, "#1a1a1e") >= 1.28) ||
          // White or near black is the last resort, and never worse than this.
          !(contrast(p.field, p.ink) >= 4.4) ||
          !(contrast(p.deep, p.onDeep) >= 4.4)
        )
          broken.push(`${primary} ${secondary}`);
      }
    expect(primaries).toHaveLength(4096);
    expect(broken).toEqual([]);
  });

  it("draws a sign for a name the letters cannot write", () => {
    const club = { name: "Зенит", short: "", primary: "#14532d" };
    expect(sign(club, 0, 0, 160)).toContain("<path");
  });

  it("writes as much of a name as a form takes", () => {
    expect(writable("M".repeat(500))).toBe("M".repeat(120));
  });
  it("draws with control characters in a name", async () => {
    const { byteLength } = await drawPicture(
      spec(
        { us: { name: "Ice\u0000Owls", short: "IO", primary: "#14532d" } },
        "Ice\u0001Owls vs\ud800 Northshore\uffff",
      ),
    );
    expect(byteLength).toBeGreaterThan(1000);
  });
});

describe("drawing a picture", () => {
  it("draws the face with its punched notch see-through, the same spec under the same key", {
    timeout: 60_000,
  }, async () => {
    const first = await drawn(spec());
    expect(await png(first.bytes)).toEqual({
      width: PICTURE_WIDTH,
      height: HEIGHT,
      // RGBA: the punched notch lets the channel through.
      colorType: 6,
      edge: 255,
      notch: 0,
    });
    const again = await drawn(spec({}, "Other words"));
    expect(again).toMatchObject({ key: first.key, cached: true });
    expect(await pictureKey(spec({ time: "10:00 PM" }))).not.toBe(first.key);
  });

  it("draws a player's own ticket, home or away, with and without a number", async () => {
    const own = (data: object) => {
      const game = spec();
      return drawPicture({
        ...game,
        face: "yours",
        data: { ...game.data, who: "Bo", word: "Line 2", ...data },
      });
    };
    const home = await own({ number: "8", kit: "dark" });
    expect(await png(home)).toBeTruthy();
    expect(await own({ kit: "light" })).not.toEqual(home);
  });

  it("draws a practice, clubs without logos, and names in any script", {
    timeout: 60_000,
  }, async () => {
    for (const data of [
      { them: undefined, what: "Practice" },
      {
        us: { name: "Équipe Élan", short: "ÉÉ" },
        them: { name: "Ярославль", short: "" },
      },
    ]) {
      const image = await drawn(spec(data));
      expect((await png(image.bytes)).width).toBe(PICTURE_WIDTH);
    }
  });

  it("draws PNG, JPEG and GIF logos, and letters for a broken one", {
    timeout: 60_000,
  }, async () => {
    const club = (hash: string) => ({
      name: "Ice Owls",
      short: "IO",
      logo: { hash, from: "team" as const },
    });
    await inServer((core, sql) => {
      const logos = new TeamLogos(sql);
      for (const [type, data] of Object.entries(LOGOS))
        logos.store(type, decode(data).buffer, `image/${type}`, Date.now());
      logos.store(
        "broken",
        decode(LOGOS.png).buffer.slice(0, 12),
        "image/png",
        Date.now(),
      );
      return core.storage.sql.databaseSize;
    });
    const plain = await drawn(spec({ us: club("none") }));
    const broken = await drawn(spec({ us: club("broken") }));
    expect(broken.bytes).toEqual(plain.bytes);
    for (const type of Object.keys(LOGOS))
      expect((await drawn(spec({ us: club(type) }))).bytes).not.toEqual(
        plain.bytes,
      );
  });

  it("keeps no drawing of a clip, and keeps the others", async () => {
    const still = decode(LOGOS.jpeg);
    await (env as unknown as Env).HONE_FILM.put("still", still);
    const clip = await runInDurableObject(workshop(), (_, state) =>
      picture(
        { storage: state.storage, env } as unknown as Core,
        {
          face: "clip",
          alt: "A clip",
          data: { still: { key: "still", offset: 0, bytes: still.length } },
        },
        state.exports.Pictures as unknown as Painter,
      ),
    );
    expect(clip.bytes.length).toBeGreaterThan(0);
    expect(await kept()).toEqual([]);
    const { key } = await drawn(spec());
    expect((await kept()).map((row) => row.key)).toEqual([key]);
  });
  it("forgets a picture unused for three days and the oldest beyond the limit", {
    timeout: 60_000,
  }, async () => {
    const add = (key: string, size: number, age: number) =>
      inServer((_, sql) => {
        sql.exec(
          "INSERT INTO pictures (key, bytes, used_at) VALUES (?, ?, ?)",
          key,
          new Uint8Array(size),
          Date.now() - age,
        );
      });
    await add("stale", 10, 4 * 86_400_000);
    const each = 1_900_000;
    const count = Math.ceil(KEEP_BYTES / each);
    for (let n = 0; n < count; n++) await add(`big${n}`, each, 1000 * (n + 1));
    const { key } = await drawn(spec());
    const left = (await kept()).map((row) => row.key);
    expect(left).toContain(key);
    expect(left).not.toContain("stale");
    expect(left).not.toContain(`big${count - 1}`);
    expect(left).toContain("big0");
  });
});

describe("old marks", () => {
  it("are removed by age when the alarm runs, which it is set to do", async () => {
    const day = 86_400_000;
    const now = Date.now();
    const keys = () =>
      runInDurableObject(workshop(), (_, state) =>
        [...state.storage.kv.list({ prefix: "picture-" })].map(([key]) => key),
      );
    await runInDurableObject(workshop(), async (_, state) => {
      const { kv } = state.storage;
      kv.put("picture-refused:1", now - 1);
      kv.put("picture-refused:2", now + 1000);
      kv.put("picture-drawing:old", { at: now - 4 * day, count: 3 });
      kv.put("picture-drawing:new", { at: now - 2 * day, count: 3 });
      kv.put("picture-drawing:look:old", { at: now - 4 * day, count: 3 });
      await state.storage.setAlarm(now);
    });
    await runDurableObjectAlarm(workshop());
    expect(await keys()).toEqual(["picture-drawing:new", "picture-refused:2"]);
    const wake = await runInDurableObject(workshop(), (_, state) =>
      state.storage.getAlarm(),
    );
    expect(wake).not.toBeNull();
    expect(Number(wake)).toBeLessThanOrEqual(
      Math.ceil((now + 1000) / day) * day,
    );
  });
});

describe("the card's picture", () => {
  it("goes with the first publish in one request", {
    timeout: 60_000,
  }, async () => {
    await seed();
    answered();
    await pass();
    expect(calls()).toHaveLength(1);
    const [call] = calls() as [Call];
    expect(call[1].method).toBe("POST");
    const body = payload(call);
    expect(body).toMatchObject({
      enforce_nonce: true,
      allowed_mentions: { parse: [] },
      attachments: [
        {
          id: 0,
          filename: "ticket.png",
          description: "Wed Jan 2, 9:30 PM, Ice Owls vs Northshore, Rink 2",
        },
      ],
    });
    expect(body.pictures).toBeUndefined();
    expect(
      body.components.map((part: { type: number }) => part.type),
    ).toContain(12);
    const form = call[1].body as FormData;
    expect([...form.keys()]).toEqual(["payload_json", "files[0]"]);
    expect(await posts()).toMatchObject([{ attachment_id: "f1", active: 1 }]);
  });

  it("is drawn once when two answers arrive together, and the last words win", {
    timeout: 60_000,
  }, async () => {
    await seed();
    answered();
    await pass();
    await change();
    await change();
    await pass();
    expect(calls()).toHaveLength(2);
    expect(await kept()).toHaveLength(1);
    const [post] = await posts();
    expect(post?.published_revision).toBe(post?.revision);
    expect(post?.attachment_id).toBe("f2");
  });

  it("makes one message when a restart falls between the send and its write", {
    timeout: 60_000,
  }, async () => {
    expectLogs("discord_delivery_retry");
    await seed();
    answered();
    firstWrite(() => {
      throw new Error("Connection lost");
    });
    await pass();
    await evictDurableObject(workshop());
    await pass();
    const [lost, again] = calls().map(payload);
    expect(calls()).toHaveLength(2);
    expect(again.nonce).toBe(lost.nonce);
    const [post] = await posts();
    expect(post?.attachment_id).toBe("f1");
    expect(post?.message_id).toBeTruthy();
  });

  it("is left out when drawing fails, and returns with the next edit", {
    timeout: 60_000,
  }, async () => {
    expectLogs("picture_failed");
    await seed();
    answered();
    await inServer((_, sql) => {
      sql.exec("ALTER TABLE pictures RENAME TO pictures_away");
    });
    await pass();
    const [words] = calls() as [Call];
    expect(words[1].body).not.toBeInstanceOf(FormData);
    expect(JSON.stringify(payload(words))).not.toContain("attachment://");
    expect(await posts()).toMatchObject([{ active: 1, picture_key: null }]);
    await inServer((_, sql) => {
      sql.exec("ALTER TABLE pictures_away RENAME TO pictures");
    });
    await change();
    await pass();
    expect(calls()[1]?.[1].body).toBeInstanceOf(FormData);
    expect((await posts())[0]?.picture_key).toBeTruthy();
  });

  it("is sent without when Discord refuses files, and none is tried there for a day", {
    timeout: 60_000,
  }, async () => {
    expectLogs("picture_refused");
    await seed();
    answered();
    allowed(VIEW_CHANNEL | SEND_MESSAGES);
    firstWrite(() => Response.json({ code: 50013 }, { status: 403 }));
    await pass();
    expect(calls()).toHaveLength(2);
    expect(calls()[1]?.[1].body).not.toBeInstanceOf(FormData);
    expect(await posts()).toMatchObject([{ active: 1, attempts: 0 }]);
    await change();
    await pass();
    expect(calls()).toHaveLength(3);
    expect(calls()[2]?.[1].body).not.toBeInstanceOf(FormData);
  });

  it.each([
    [400, { code: 50035 }],
    [413, {}],
  ])(
    "is sent in words after any %i to a file, and tried again with the next edit",
    { timeout: 60_000 },
    async (status, body) => {
      expectLogs("picture_refused");
      await seed();
      answered();
      firstWrite(() => Response.json(body, { status }));
      await pass();
      expect(calls()).toHaveLength(2);
      expect(calls()[1]?.[1].body).not.toBeInstanceOf(FormData);
      expect(await posts()).toMatchObject([{ active: 1, attempts: 0 }]);
      await change();
      await pass();
      expect(calls()[2]?.[1].body).toBeInstanceOf(FormData);
    },
  );

  it.each([
    ["the bot cannot see the channel", { code: 50001 }, 0n],
    ["the bot may not post there", { code: 50013 }, VIEW_CHANNEL],
    ["Discord names no reason", {}, VIEW_CHANNEL | SEND_MESSAGES],
  ])(
    "is not tried again in words when %s",
    {
      timeout: 60_000,
    },
    async (_, body, rights) => {
      expectLogs("post_unavailable");
      await seed();
      answered();
      allowed(rights);
      firstWrite(() => Response.json(body, { status: 403 }));
      await pass();
      await pass();
      expect(calls()).toHaveLength(1);
      expect(await posts()).toMatchObject([{ active: 0, message_id: null }]);
      expect(
        await inServer((core) =>
          core.storage.kv.get(`picture-refused:${channelId}`),
        ),
      ).toBeUndefined();
    },
  );

  it("drops the file of a message whose reply named no attachment", {
    timeout: 60_000,
  }, async () => {
    await seed();
    answered();
    await pass();
    await inServer((_, sql) => {
      sql.exec("UPDATE posts SET attachment_id = NULL");
    });
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put(
        `picture-refused:${channelId}`,
        Date.now() + 3_600_000,
      );
    });
    await change();
    await pass();
    expect(calls()[1]?.[1].method).toBe("PATCH");
    expect(payload(calls()[1] as Call).attachments).toEqual([]);
  });

  it("drops the file of an earlier message that a retry in words got back", {
    timeout: 60_000,
  }, async () => {
    await seed();
    answered();
    await pass();
    await inServer((_, sql) => {
      sql.exec("UPDATE posts SET picture_key = NULL");
    });
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put(
        `picture-refused:${channelId}`,
        Date.now() + 3_600_000,
      );
    });
    await change();
    await pass();
    expect(calls()[1]?.[1].method).toBe("PATCH");
    expect(payload(calls()[1] as Call).attachments).toEqual([]);
  });

  /** A pass during which the drawing never answers, until its time is up. */
  const slowPass = async (draw: { mock: { calls: unknown[] } }) => {
    await due();
    await runInDurableObject(workshop(), async (instance) => {
      const running = instance.alarm();
      await vi.waitFor(() => expect(draw.mock.calls).not.toHaveLength(0));
      await vi.advanceTimersByTimeAsync(10_000);
      await running;
    });
  };
  // Still working when its time is up: a promise nothing will settle is failed
  // by the runtime at once, which is an end that was seen.
  const never = (): Promise<Uint8Array> =>
    scheduler.wait(3000).then(() => new Uint8Array());

  it("goes in words when the drawing, outside the server's object, is stopped at a limit", {
    timeout: 60_000,
  }, async () => {
    expectLogs("picture_failed");
    await seed();
    answered();
    const draw = vi
      .spyOn(Pictures.prototype, "draw")
      .mockImplementationOnce(() =>
        Promise.reject(new Error("Worker exceeded CPU time limit.")),
      );
    await pass();
    expect(calls()).toHaveLength(1);
    expect(calls()[0]?.[1].body).not.toBeInstanceOf(FormData);
    expect(await posts()).toMatchObject([{ active: 1, attempts: 0 }]);
    // A failure that was seen is no reason to leave the drawing alone.
    await change();
    await pass();
    expect(draw).toHaveBeenCalledTimes(2);
    expect(calls()[1]?.[1].body).toBeInstanceOf(FormData);
  });

  it("does not start a drawing again for ten minutes after one that did not answer in time", {
    timeout: 60_000,
  }, async () => {
    expectLogs("picture_failed");
    await seed();
    answered();
    const draw = vi
      .spyOn(Pictures.prototype, "draw")
      .mockImplementationOnce(never);
    await slowPass(draw);
    expect(calls()[0]?.[1].body).not.toBeInstanceOf(FormData);
    expect(await posts()).toMatchObject([{ active: 1, attempts: 0 }]);
    await change();
    await pass();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(calls()[1]?.[1].body).not.toBeInstanceOf(FormData);
    vi.advanceTimersByTime(600_000);
    await change();
    await pass();
    expect(calls()[2]?.[1].body).toBeInstanceOf(FormData);
  });

  it("is tried once more after ten minutes, then once a day, until an end is seen", {
    timeout: 60_000,
  }, async () => {
    const draw = vi.fn(never);
    await runInDurableObject(workshop(), async (_, state) => {
      const run = (painter: Painter) =>
        picture({ storage: state.storage } as Core, spec(), painter);
      /** A drawing whose end nobody sees. */
      const lost = async () => {
        const before = draw.mock.calls.length;
        const failure = expect(run({ draw, move: draw })).rejects.toThrow(
          "Took too long",
        );
        await vi.waitFor(() => expect(draw.mock.calls.length).toBe(before + 1));
        await vi.advanceTimersByTimeAsync(5000);
        await failure;
      };
      const left = () =>
        expect(run({ draw, move: draw })).rejects.toThrow("did not finish");
      const wait = (minutes: number) =>
        vi.advanceTimersByTime(minutes * 60_000);

      await lost();
      wait(9);
      await left();
      wait(1);
      await lost();
      wait(10);
      await left();
      wait(1440);
      await lost();
      wait(10);
      await left();
      wait(1440);
      await expect(
        run({ draw: () => Promise.reject(new Error("Seen")), move: draw }),
      ).rejects.toThrow("Seen");
      await lost();
      wait(10);
      await lost();
    });
  });

  it("sends the picture while a look at it has not finished", {
    timeout: 60_000,
  }, async () => {
    const draw = vi.fn(never);
    await runInDurableObject(workshop(), async (_, state) => {
      const core = { storage: state.storage } as Core;
      const failure = expect(
        previewPicture(core, spec(), { draw, move: draw }),
      ).rejects.toThrow("Took too long");
      await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce());
      const sent = await picture(core, spec(), {
        draw: () => Promise.resolve(new Uint8Array([1])),
        move: draw,
      });
      expect(sent.bytes).toEqual(new Uint8Array([1]));
      await vi.advanceTimersByTimeAsync(5000);
      await failure;
    });
  });

  it("holds a look at a picture to the same limit, under a mark of its own", {
    timeout: 60_000,
  }, async () => {
    const draw = vi.fn(never);
    await runInDurableObject(workshop(), async (_, state) => {
      const look = () =>
        previewPicture({ storage: state.storage } as Core, spec(), {
          draw,
          move: draw,
        });
      const failure = expect(look()).rejects.toThrow("Took too long");
      await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(5000);
      await failure;
      await expect(look()).rejects.toThrow("did not finish");
      expect(draw).toHaveBeenCalledOnce();
      expect(
        state.storage.sql.exec("SELECT * FROM pictures").toArray(),
      ).toEqual([]);
    });
  });

  it("costs ten minutes, not a day, when a drawing is cut off", {
    timeout: 60_000,
  }, async () => {
    expectLogs("picture_failed");
    await seed();
    answered();
    const draw = vi
      .spyOn(Pictures.prototype, "draw")
      .mockImplementationOnce(never);
    const lost = pass().catch(() => {});
    await vi.waitFor(() => expect(draw).toHaveBeenCalled());
    await abortAllDurableObjects();
    await lost;
    await pass();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(calls()).toHaveLength(1);
    expect(calls()[0]?.[1].body).not.toBeInstanceOf(FormData);
    await change();
    await pass();
    expect(draw).toHaveBeenCalledTimes(1);
    expect(calls()[1]?.[1].body).not.toBeInstanceOf(FormData);
    // The clock alone: the cut-off drawing's limit must not ring in a gone object.
    vi.setSystemTime(Date.now() + 600_000);
    await change();
    await pass();
    expect(calls()[2]?.[1].body).toBeInstanceOf(FormData);
  });

  it("goes in words when the game's picture cannot be put together", {
    timeout: 60_000,
  }, async () => {
    expectLogs("picture_failed");
    await seed();
    answered();
    await inServer((_, sql) => {
      sql.exec("ALTER TABLE games RENAME COLUMN opponent_team_id TO away");
    });
    await pass();
    expect(calls()).toHaveLength(1);
    expect(JSON.stringify(payload(calls()[0] as Call))).toContain("Northshore");
    expect(await posts()).toMatchObject([{ active: 1, picture_key: null }]);
  });

  it("shows letters while a logo does not come, and the logo once it does", {
    timeout: 60_000,
  }, async () => {
    expectLogs("picture_logo_failed");
    const image = vi.fn((): Promise<unknown> => new Promise<unknown>(() => {}));
    const of = spec({
      us: {
        name: "Ice Owls",
        short: "IO",
        logo: { hash: "far", from: "league", provider: "far" },
      },
    });
    const draw = () =>
      runInDurableObject(workshop(), async (_, state) => {
        const running = picture(
          {
            storage: state.storage,
            env: { LEAGUE_FEEDS: { getByName: () => ({ image }) } },
          } as unknown as Core,
          of,
          state.exports.Pictures as unknown as Painter,
        );
        await vi.waitFor(() => expect(image).toHaveBeenCalled());
        await vi.advanceTimersByTimeAsync(4000);
        return running;
      });
    const letters = await draw();
    expect(letters.key).not.toBe(await pictureKey(of));
    image.mockImplementation(async () => ({
      bytes: decode(LOGOS.png).buffer,
      mime: "image/png",
    }));
    const logo = await draw();
    expect(logo.key).toBe(await pictureKey(of));
    expect(logo.bytes).not.toEqual(letters.bytes);
  });

  it("follows a moved game, and leaves a called-off or removed one without it", {
    timeout: 60_000,
  }, async () => {
    await seed();
    answered();
    await pass();
    const [first] = await posts();
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET starts_at = starts_at + 86400, ends_at = ends_at + 86400",
      );
    });
    await change();
    await pass();
    expect(calls()[1]?.[1].body).toBeInstanceOf(FormData);
    const [moved] = await posts();
    expect(moved?.picture_key).not.toBe(first?.picture_key);
    expect(payload(calls()[1] as Call).attachments[0].description).toContain(
      "Jan 3",
    );

    await inServer((_, sql) => {
      sql.exec("UPDATE games SET status = 'cancelled'");
    });
    await change();
    await pass();
    const off = calls()[2] as Call;
    expect(off[1].method).toBe("PATCH");
    expect(off[1].body).not.toBeInstanceOf(FormData);
    expect(payload(off).attachments).toEqual([]);
    expect(JSON.stringify(payload(off))).not.toContain("attachment://");
    expect(await posts()).toMatchObject([
      { picture_key: null, attachment_id: null },
    ]);

    await inServer((_, sql) => {
      sql.exec("DELETE FROM games");
    });
    await change();
    await pass();
    expect(calls()).toHaveLength(3);
    expect(await posts()).toMatchObject([{ active: 0 }]);
  });

  it("draws at most eight new pictures a pass, and none twice", {
    timeout: 120_000,
  }, async () => {
    await seed(Array.from({ length: 10 }, (_, n) => `Team ${n + 1}`));
    answered();
    await pass();
    expect(calls()).toHaveLength(8);
    expect((await posts()).filter((post) => post.attempts)).toEqual([]);
    await pass();
    expect(calls()).toHaveLength(10);
    expect(await kept()).toHaveLength(10);
  });

  it("adds its columns to a database with posts, also when run twice", async () => {
    await seed();
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec("ALTER TABLE posts DROP COLUMN picture_key");
      sql.exec("ALTER TABLE posts DROP COLUMN attachment_id");
      sql.exec("DROP TABLE pictures");
      const step = CORE_MIGRATIONS.filter(
        (migration) => migration.name === "core-0017-post-pictures",
      );
      for (let run = 0; run < 2; run++) {
        sql.exec(
          "DELETE FROM _migrations WHERE name = 'core-0017-post-pictures'",
        );
        runMigrations(state.storage, step);
      }
      expect(
        sql.exec("SELECT picture_key, attachment_id FROM posts").toArray(),
      ).toEqual([{ picture_key: null, attachment_id: null }]);
      expect(sql.exec("SELECT * FROM pictures").toArray()).toEqual([]);
    });
  });
});

describe("an edit whose answer was lost", () => {
  const rink = (to: string) =>
    inServer((_, sql) => {
      sql.exec("UPDATE games SET rink = ?", to);
      sql.exec("UPDATE posts SET revision = revision + 1");
    });
  /** Discord takes the next edit, and its answer never arrives. */
  const loseNextEdit = (lose: () => Promise<Response>) => {
    const usual = outbound.getMockImplementation() as typeof fetch;
    let done = false;
    outbound.mockImplementation(async (url, init) => {
      if (done || init?.method !== "PATCH") return usual(url, init);
      done = true;
      return lose();
    });
    return () => done;
  };
  /** The message stands, the game moves, and Discord's answer to that edit is lost. */
  const lostEdit = async (lose: () => Promise<Response>) => {
    await seed();
    answered();
    await pass();
    await rink("Rink 3");
    return loseNextEdit(lose);
  };
  const sendsTheStateBack = async () => {
    await rink("Rink 2");
    await inServer((_, sql) => {
      sql.exec("UPDATE posts SET next_attempt = 0");
    });
    await pass();
    expect(calls()).toHaveLength(3);
    expect(calls()[2]?.[1].method).toBe("PATCH");
    expect(JSON.stringify(payload(calls()[2] as Call))).toContain("Rink 2");
    expect(await posts()).toMatchObject([{ active: 1, last_error: null }]);
  };

  it.each([
    [
      "the request times out",
      () => Promise.reject(new DOMException("Timed out", "TimeoutError")),
    ],
    [
      "Discord answers with a server error",
      async () => Response.json({}, { status: 500 }),
    ],
  ])(
    "is sent again after the state goes back, when %s",
    {
      timeout: 60_000,
    },
    async (_, lose) => {
      expectLogs("discord_delivery_retry");
      await lostEdit(lose);
      await pass();
      await sendsTheStateBack();
    },
  );

  it("is sent again after the state goes back, when a restart cuts it off", {
    timeout: 60_000,
  }, async () => {
    const reached = await lostEdit(() =>
      scheduler.wait(3000).then(() => Response.json({})),
    );
    const lost = pass().catch(() => {});
    await vi.waitFor(() => expect(reached()).toBe(true));
    await abortAllDurableObjects();
    await lost;
    await sendsTheStateBack();
  });

  it("leaves no delivery error once the message is known to say it already", {
    timeout: 60_000,
  }, async () => {
    await seed();
    answered();
    await pass();
    await inServer((_, sql) => {
      sql.exec(
        "UPDATE posts SET revision = revision + 1, last_error = 'Discord did not respond.'",
      );
    });
    await pass();
    expect(calls()).toHaveLength(1);
    expect(await posts()).toMatchObject([{ active: 1, last_error: null }]);
  });
});

describe("a direct message's picture", () => {
  const queued = () =>
    inServer((_, sql) =>
      sql
        .exec<{ attempts: number; next_attempt: number }>(
          "SELECT attempts, next_attempt FROM notices",
        )
        .toArray(),
    );
  /** One direct message with a picture waits, and Discord answers its first send like this. */
  const sendAnswered = async (reply: () => Response) => {
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("guild-id", guildId);
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
      });
      state.storage.sql.exec(
        "INSERT INTO notices (id, user_id, message, next_attempt, module) VALUES ('test:picture', '42', ?, 0, 'team')",
        JSON.stringify(
          view({
            picture: spec(),
            body: [text("In for Thursday")],
            ways: [press("back", "sharpen:upcoming")],
          }),
        ),
      );
    });
    answered();
    firstWrite(reply);
    await pass();
  };

  it.each([
    [
      "Discord asks to wait",
      () => Response.json({ retry_after: 90 }, { status: 429 }),
      90_000,
    ],
    ["Discord has a server error", () => Response.json({}, { status: 503 }), 1],
    [
      "the network fails",
      () => {
        throw new Error("Connection lost");
      },
      1,
    ],
  ])(
    "waits and keeps its picture when %s",
    {
      timeout: 60_000,
    },
    async (_, reply, wait) => {
      expectLogs("discord_delivery_retry");
      await sendAnswered(reply);
      expect(calls()).toHaveLength(1);
      const [notice] = await queued();
      expect(notice?.attempts).toBe(1);
      expect(notice?.next_attempt).toBeGreaterThanOrEqual(Date.now() + wait);
      vi.advanceTimersByTime(wait + 60_000);
      await pass();
      expect(calls()).toHaveLength(2);
      expect(calls()[1]?.[1].body).toBeInstanceOf(FormData);
      expect(await queued()).toEqual([]);
    },
  );

  it.each([
    [400, { code: 50035 }],
    [403, { code: 50013 }],
    [413, { code: 40005 }],
  ])(
    "goes in words alone when Discord refuses the file with %i",
    {
      timeout: 60_000,
    },
    async (status, body) => {
      expectLogs("picture_refused");
      await sendAnswered(() => Response.json(body, { status }));
      expect(calls()).toHaveLength(2);
      expect(calls()[1]?.[1].body).not.toBeInstanceOf(FormData);
      expect(JSON.stringify(payload(calls()[1] as Call))).toContain(
        "In for Thursday",
      );
      expect(await queued()).toEqual([]);
      // A direct message is no channel of the server: there are no rights to ask about.
      expect(
        (outbound.mock.calls as unknown as Call[]).filter(([url]) =>
          String(url).includes("/notices"),
        ),
      ).toEqual([]);
    },
  );
});

describe("a private view's picture", () => {
  const body = [text("In for Thursday")];
  const ways = [press("back", "sharpen:upcoming")] as const;
  const file = "attachment://ticket.png";

  it("stands on top, or beside the first words", () => {
    const top = view({ picture: spec(), body, ways });
    expect(top.components?.[0]).toMatchObject({
      type: 12,
      items: [{ media: { url: file }, description: spec().alt }],
    });
    const drawnPlate = view({
      plate: { say: "Kim", note: "Defence", face: spec() },
      body,
      ways,
    });
    expect(drawnPlate.pictures).toEqual([spec()]);
    expect(drawnPlate.components?.[0]).toMatchObject({
      type: 9,
      accessory: { type: 11, media: { url: file }, description: spec().alt },
    });
    const linked = view({
      plate: {
        say: "Kim",
        thumb: { url: "https://example.com/kim.png", description: "Kim" },
      },
      body,
      ways,
    });
    expect(linked.pictures).toBeUndefined();
    for (const one of [top, drawnPlate, linked])
      expect(messageViolations(one)).toEqual([]);
    // Without the file every word is still there.
    expect(JSON.stringify(outgoing(top, false))).not.toContain(file);
    expect(outgoing(drawnPlate, false).components?.[0]).toMatchObject({
      type: 10,
      content: "### Kim\nDefence",
    });
  });

  it("goes with the answer to the press, and the words go alone when the file is refused", {
    timeout: 60_000,
  }, async () => {
    const shown = view({ picture: spec(), body, ways });
    const sent: (string | FormData)[] = [];
    let refuses = false;
    outbound.mockImplementation(async (url, init) => {
      if (!String(url).endsWith("/messages/@original"))
        return Response.json({ id: nextId() });
      sent.push(init?.body as string | FormData);
      return refuses && init?.body instanceof FormData
        ? Response.json({ code: 40005 }, { status: 413 })
        : Response.json({ id: nextId() });
    });
    const answer = async () => {
      sent.length = 0;
      await runInDurableObject(workshop(), async (instance) => {
        const server = instance as unknown as {
          respond(i: object, message: object): object;
          schedule(): Promise<void>;
        };
        const i = interaction({ type: 3 });
        expect(privateMessage(shown, i, (m) => server.respond(i, m))).toEqual(
          expect.objectContaining({ type: 5 }),
        );
        await server.schedule();
      });
      await due();
      await runDurableObjectAlarm(workshop());
    };
    await answer();
    expect(sent).toHaveLength(1);
    const form = sent[0] as FormData;
    expect([...form.keys()]).toEqual(["payload_json", "files[0]"]);
    expect(String(form.get("payload_json"))).toContain(file);
    expect(String(form.get("payload_json"))).not.toContain('"pictures"');

    expectLogs("picture_refused");
    refuses = true;
    await answer();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain("In for Thursday");
    expect(sent[1]).not.toContain(file);
  });
});

describe("the moving win", () => {
  /** The card out, then the game over with this score, sent in the card's place. */
  const card = async () => {
    await seed();
    answered();
    await pass();
  };
  const over = (ours: number | null, theirs: number | null) =>
    inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET status = ?, goals_for = ?, goals_against = ?, result_source = 'ca', revision = revision + 1",
        ours === null ? "forfeit" : "final",
        ours,
        theirs,
      );
      sql.exec("UPDATE posts SET revision = revision + 1");
    });
  /** The file of the last message write, and whether the words name it. */
  const sent = async () => {
    const call = calls().at(-1) as Call;
    const file = (call[1].body as FormData).get("files[0]") as File;
    expect(JSON.stringify(payload(call))).toContain(
      `attachment://${file.name}`,
    );
    return {
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    };
  };
  const moving = () => vi.spyOn(Pictures.prototype, "move");

  it("goes once with a win's first final, and the next edit is still", {
    timeout: 60_000,
  }, async () => {
    const move = moving();
    await card();
    await over(4, 2);
    await pass();
    const first = await sent();
    expect(first.name).toBe("ticket.gif");
    expect(new TextDecoder().decode(first.bytes.slice(0, 6))).toBe("GIF89a");
    expect(new DataView(first.bytes.buffer).getUint16(6, true)).toBe(680);
    expect(first.bytes.length).toBeLessThan(1_000_000);
    expect(calls().at(-1)?.[1].method).toBe("PATCH");
    await over(5, 2);
    await pass();
    expect((await sent()).name).toBe("ticket.png");
    expect(move).toHaveBeenCalledOnce();
  });

  it.each([
    ["a loss", 2, 4],
    ["a tie", 3, 3],
    ["a game without a score", null, null],
  ])(
    "never goes for %s",
    {
      timeout: 60_000,
    },
    async (_, ours, theirs) => {
      const move = moving();
      await card();
      await over(ours, theirs);
      await pass();
      expect((await sent()).name).toBe("ticket.png");
      expect(move).not.toHaveBeenCalled();
    },
  );

  it("never goes on an edit of a final already posted", {
    timeout: 60_000,
  }, async () => {
    const move = moving();
    await card();
    await over(null, null);
    await pass();
    await over(4, 2);
    await pass();
    expect((await sent()).name).toBe("ticket.png");
    expect(move).not.toHaveBeenCalled();
  });

  it.each(["made", "kept"])(
    "is the still one when it cannot be %s",
    {
      timeout: 60_000,
    },
    async (what) => {
      expectLogs("picture_failed");
      await card();
      if (what === "made")
        moving().mockRejectedValue(new Error("No room for the frames"));
      else
        await inServer((_, sql) => {
          sql.exec(
            "CREATE TRIGGER no_moving BEFORE INSERT ON pictures WHEN NEW.key LIKE '%:move' BEGIN SELECT RAISE(ABORT, 'full'); END",
          );
        });
      await over(4, 2);
      await pass();
      expect((await sent()).name).toBe("ticket.png");
      const [post] = await posts();
      expect(post?.published_revision).toBe(post?.revision);
    },
  );

  it("is made once when its delivery is tried twice", {
    timeout: 60_000,
  }, async () => {
    expectLogs("discord_delivery_retry");
    const move = moving();
    await card();
    await over(4, 2);
    const usual = outbound.getMockImplementation() as typeof fetch;
    let lost = false;
    outbound.mockImplementation(async (url, init) => {
      if (lost || init?.method !== "PATCH") return usual(url, init);
      lost = true;
      throw new Error("Connection lost");
    });
    await pass();
    await evictDurableObject(workshop());
    await pass();
    expect((await sent()).name).toBe("ticket.gif");
    expect(calls().filter(([, init]) => init.method === "PATCH")).toHaveLength(
      2,
    );
    expect(move).toHaveBeenCalledOnce();
  });
});

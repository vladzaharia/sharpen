import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { guildId, interaction, namespace, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";

/** What keeps a server from being counted as gone when it is not. */
const directory = () => namespace().getByName("member-directory");
const operator = "100000000000000900";
const ours = "100000000000000001";
const ids = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) =>
    String(200000000000000000n + BigInt(from + i)),
  );
const since = (id: string) =>
  runInDurableObject(namespace().getByName(id), (_, state) =>
    state.storage.kv.get<number>("absent-since"),
  );
const gone = async (list: string[]) =>
  (await Promise.all(list.map(since))).map((at) => at !== undefined);

type Page = string[] | (() => Response);
let asked: string[];
/** Discord lists these pages for the token of the application `app`. */
function discord(pages: Page[], app: string | (() => Response) = ours) {
  let page = 0;
  asked = [];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    asked.push(url);
    if (url.endsWith("/applications/@me"))
      return typeof app === "string" ? Response.json({ id: app }) : app();
    if (!url.includes("/users/@me/guilds"))
      return new Response("{}", { status: 404 });
    const next = pages[Math.min(page++, pages.length - 1)] ?? [];
    return typeof next === "function"
      ? next()
      : Response.json(next.map((id) => ({ id, name: "Club", icon: null })));
  });
}
const due = () =>
  runInDurableObject(directory(), (_, state) => {
    const job = state.storage.kv.get<object>("guild-sync");
    state.storage.kv.put("guild-sync", { ...job, next: 0 });
  });
async function pass() {
  await directory().bootstrapGuildDirectory();
  await due();
  await runDurableObjectAlarm(directory());
}
/** The directory already knows these, as listed. */
async function known(list: string[]) {
  discord([list]);
  await pass();
}
const held = async () => {
  const { held } = await directory().platformServers(null);
  return held && { gen: held.gen, missing: held.missing.length };
};

describe("the token of the directory pass", () => {
  it("marks nobody and clears nobody when it is another application's", async () => {
    const list = ids(0, 4);
    await known(list);
    await known(list.slice(0, 3));
    const [first] = [await since(list[3]!)];
    discord([[list[3]!]], "100000000000000002");
    await pass();
    await pass();
    expect(await gone(list.slice(0, 3))).toEqual([false, false, false]);
    expect(await since(list[3]!)).toBe(first);
    expect(asked.some((url) => url.includes("/users/@me/guilds"))).toBe(false);
    // The next pass with our own token goes on from there.
    discord([list]);
    await pass();
    expect(await gone(list)).toEqual([false, false, false, false]);
  });

  it("is asked once per pass, not per page, and again after a restart", async () => {
    const first = ids(0, 200);
    await knownRows(first);
    discord([first, []]);
    await pass();
    await due();
    await runDurableObjectAlarm(directory());
    expect(
      asked.filter((url) => url.endsWith("/applications/@me")),
    ).toHaveLength(1);
  });
});

/** Rows the directory holds, without waking 200 servers. */
async function knownRows(list: string[]) {
  await directory().bootstrapGuildDirectory();
  await runInDurableObject(directory(), (_, state) => {
    for (const id of list)
      state.storage.sql.exec(
        "INSERT OR IGNORE INTO platform_servers (guild_id, name, icon, installed_at, updated_at) VALUES (?, 'Club', NULL, 0, 0)",
        id,
      );
  });
}

describe("a pass that is missing too many", () => {
  it.each([
    ["nobody listed", 2, 0],
    ["one known, nobody listed", 1, 0],
    ["more than half missing", 6, 2],
  ])("marks nobody: %s", async (_, count, listed) => {
    const list = ids(0, count);
    await known(list);
    discord([list.slice(0, listed)]);
    await pass();
    await pass();
    expect(await gone(list)).toEqual(list.map(() => false));
    expect(await held()).toMatchObject({ missing: count - listed });
  });

  it.each([
    ["half missing", 6, 3],
    ["two of three missing", 3, 1],
  ])("marks them: %s", async (_, count, listed) => {
    const list = ids(0, count);
    await known(list);
    discord([list.slice(0, listed)]);
    await pass();
    expect(await gone(list)).toEqual(list.map((_, i) => i >= listed));
    expect(await held()).toBeNull();
  });

  it("clears the alert by itself when a later pass is in order", async () => {
    const list = ids(0, 4);
    await known(list);
    await known([]);
    await known(list);
    expect(await held()).toBeNull();
    expect(await gone(list)).toEqual([false, false, false, false]);
  });

  it("takes an operator's yes for exactly the missing servers of that pass", async () => {
    const list = ids(0, 5);
    await known(list);
    await known(list.slice(0, 1));
    const hold = await held();
    expect(await directory().platformGone(hold!.gen + 1, operator)).toBe(false);
    expect(await directory().platformGone(hold!.gen, operator)).toBe(true);
    expect(await held()).toBeNull();
    expect(await gone(list)).toEqual(list.map(() => false));
    await runDurableObjectAlarm(directory());
    expect(await gone(list)).toEqual([false, true, true, true, true]);
    expect(await held()).toBeNull();
    // The yes is used up: the last one going is asked about again.
    await known([]);
    expect(await since(list[0]!)).toBeUndefined();
    expect(await held()).toMatchObject({ missing: 1 });
  });

  it("does not stretch a yes to servers it was not asked about", async () => {
    const list = ids(0, 8);
    await known(list);
    await known(list.slice(0, 3));
    await directory().platformGone((await held())!.gen, operator);
    await known([]);
    expect(await gone(list)).toEqual(list.map((_, i) => i >= 3));
    expect(await held()).toMatchObject({ missing: 3 });
  });

  it("is judged once when two passes are asked for at once", async () => {
    const list = ids(0, 4);
    await known(list);
    discord([[]]);
    await Promise.all([pass(), pass()]);
    expect(await gone(list)).toEqual([false, false, false, false]);
  });

  it("counts the pages from before a restart", async () => {
    const first = ids(0, 200);
    const [last] = ids(200, 1);
    await knownRows([...first, last!]);
    discord([first, [last!]]);
    await pass();
    await evictDurableObject(directory());
    await due();
    await runDurableObjectAlarm(directory());
    expect(await held()).toBeNull();
    expect(await since(first[0]!)).toBeUndefined();
  });
});

const errors: [string, () => Response][] = [
  [
    "a timeout",
    () => {
      throw new DOMException("Timed out", "TimeoutError");
    },
  ],
  ["not JSON", () => new Response("<html>", { status: 200 })],
  ["401", () => new Response("{}", { status: 401 })],
  ["429", () => Response.json({ retry_after: 1 }, { status: 429 })],
  ["503", () => new Response("{}", { status: 503 })],
];

describe.each(errors)("an error: %s", (_, error) => {
  async function unchanged(pages: Page[], app?: () => Response) {
    const list = ids(0, 3);
    await known(list);
    await known(list.slice(0, 2));
    const before = await since(list[2]!);
    expect(before).toBeDefined();
    await knownRows(ids(300, 200));
    vi.setSystemTime(Date.now() + 60_000);
    discord(pages, app);
    await pass();
    await pass();
    expect(await gone(list.slice(0, 2))).toEqual([false, false]);
    expect(await since(list[2]!)).toBe(before);
  }
  it("on the question of the token", () => unchanged([[]], error));
  it("on the first page", () => unchanged([error]));
  it("on the second page", () => unchanged([ids(300, 200), error]));
});

describe("a server that returns", () => {
  it("loses its time on a listing and on a press, and counts from zero", async () => {
    const list = [guildId, ...ids(0, 2)];
    await known(list);
    await known(list.slice(1));
    const first = (await since(guildId))!;
    await known(list);
    expect(await since(guildId)).toBeUndefined();
    vi.setSystemTime(Date.now() + 60_000);
    await known(list.slice(1));
    expect(await since(guildId)).toBeGreaterThan(first);
    expectLogs();
    await workshop().handle(interaction({ data: { name: "sharpen" } }));
    expect(await since(guildId)).toBeUndefined();
  });
});

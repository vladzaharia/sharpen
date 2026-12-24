import {
  createExecutionContext,
  env,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetMinimums,
  oldestBuild,
  updateBy,
} from "../src/core/oldest-build";
import type { Env } from "../src/env";
import worker from "../src/index";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";

const OPERATOR = "200000000000000001";
const bindings = { ...env, PLATFORM_OPERATORS: OPERATOR } as Env;
const directory = () => bindings.WORKSHOPS.getByName("member-directory");

const feed = (versionCode: number) =>
  outbound.mockImplementation(async (input) => {
    const slug = String(input instanceof Request ? input.url : input).includes(
      "rally",
    )
      ? "rally"
      : "stride";
    return Response.json({
      packageName: `here.sharpen.${slug}`,
      versionCode,
    });
  });

const call = (path: string, init: RequestInit = {}) =>
  worker.fetch(
    new Request(`https://sharpen.here${path}`, init),
    bindings,
    createExecutionContext(),
  );

async function operator(id = OPERATOR, ua = "Mozilla/5.0") {
  const { cookie, csrf } = await signedIn(
    { id },
    { origin: "https://sharpen.here" },
  );
  return {
    get: (path = "/api/platform/apps") =>
      call(path, { headers: { Cookie: cookie } }),
    post: (body: unknown, path = "/api/platform/apps", token = csrf) =>
      call(path, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://sharpen.here",
          "Content-Type": "application/json",
          "X-CSRF-Token": token,
          "User-Agent": ua,
        },
        body: JSON.stringify(body),
      }),
    read: () =>
      call("/api/session", {
        headers: { Cookie: cookie, "User-Agent": ua },
      }),
  };
}

const rows = (sql: string) =>
  runInDurableObject(directory(), (_, { storage }) =>
    storage.sql.exec(sql).toArray(),
  );
const history = () =>
  rows("SELECT action, guild_id, detail FROM platform_audit ORDER BY id");

const set = (
  app: string,
  system: string,
  build: number,
  day: string | null = null,
  seen: unknown = null,
) => ({ app, system, to: { build, day }, seen });

beforeEach(async () => {
  forgetMinimums();
  feed(1050);
  await runInDurableObject(directory(), (_, { storage }) => {
    storage.sql.exec("DELETE FROM app_minimums");
    storage.sql.exec("DELETE FROM app_seen_builds");
    storage.sql.exec("DELETE FROM platform_audit");
  });
});
afterEach(() => vi.useRealTimers());

describe("setting the oldest app allowed", () => {
  it("is for the platform administrator only", async () => {
    const other = await operator("200000000000000002");
    const read = await other.get();
    const nothing = await other.get("/api/nothing-here");
    expect(read.status).toBe(nothing.status);
    expect(await read.text()).toBe(await nothing.text());
    // A write is answered as one to an address that does not exist.
    const body = set("Stride", "Android", 1001);
    const refused = await other.post(body);
    const unknown = await other.post(body, "/api/nothing-here");
    expect(refused.status).toBe(unknown.status);
    expect(await refused.text()).toBe(await unknown.text());
    expect(await rows("SELECT * FROM app_minimums")).toEqual([]);
  });

  it("refuses what is not a build, or one above the newest", async () => {
    const admin = await operator();
    for (const build of [null, "7", 0, -1, 1.5, 1e20, 1051])
      expect(
        (await admin.post(set("Stride", "Android", build as number))).status,
        String(build),
      ).toBe(400);
    expect(await rows("SELECT * FROM app_minimums")).toEqual([]);
  });

  it("needs the page's own token", async () => {
    const admin = await operator();
    const response = await admin.post(
      set("Stride", "Android", 1001),
      "/api/platform/apps",
      "stale",
    );
    expect(response.status).toBe(403);
    expect(await rows("SELECT * FROM app_minimums")).toEqual([]);
  });

  it("keeps each app and system apart, each with its history", async () => {
    const admin = await operator();
    await directory().platformSeeBuild("Stride", 1040);
    await directory().platformSeeBuild("Rally", 1041);
    for (const [app, system, build] of [
      ["Stride", "iOS", 1010],
      ["Stride", "Android", 1011],
      ["Rally", "iOS", 1012],
      ["Rally", "Android", 1013],
    ] as const) {
      expect((await admin.post(set(app, system, build))).status).toBe(200);
      expect(await oldestBuild(bindings, app, system)).toBe(build);
    }
    const page = await (await admin.get()).json<{ apps: unknown[] }>();
    expect(page.apps).toHaveLength(4);
    expect(page.apps[0]).toMatchObject({
      app: "Stride",
      system: "iOS",
      minimum: { build: 1010, day: null },
      newest: 1040,
    });
    expect(page.apps[1]).toMatchObject({ newest: 1050, seenAt: null });
    const written = await history();
    expect(written).toHaveLength(4);
    expect(written[0]).toMatchObject({ action: "app-minimum", guild_id: "" });
    const audit = await directory().platformAudit();
    expect(audit[0]).toMatchObject({
      guildId: null,
      accountId: null,
      app: {
        app: "Rally",
        system: "Android",
        from: null,
        to: { build: 1013, day: null },
      },
    });
  });

  it("refuses a build above the newest one known", async () => {
    const admin = await operator();
    const above = await admin.post(set("Stride", "Android", 1051));
    expect(above.status).toBe(400);
    const none = await admin.post(set("Stride", "iOS", 1001));
    expect(none.status).toBe(400);
    outbound.mockImplementation(async () => new Response("", { status: 500 }));
    const unread = await admin.post(set("Stride", "Android", 1001));
    expect(unread.status).toBe(400);
    expect(await history()).toEqual([]);
  });

  it("takes one of two writes made from the same page", async () => {
    const admin = await operator();
    const answers = await Promise.all([
      admin.post(set("Stride", "Android", 1010)),
      admin.post(set("Stride", "Android", 1020)),
    ]);
    expect(answers.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    expect(await rows("SELECT * FROM app_minimums")).toHaveLength(1);
    expect(await history()).toHaveLength(1);
  });

  it("removes, and can put back what was there", async () => {
    const admin = await operator();
    const before = { build: 1010, day: "2099-01-12" };
    await admin.post(set("Rally", "Android", 1010, "2099-01-12"));
    const removed = await admin.post({
      app: "Rally",
      system: "Android",
      to: null,
      seen: before,
    });
    expect(removed.status).toBe(200);
    expect(await rows("SELECT * FROM app_minimums")).toEqual([]);
    await admin.post({
      app: "Rally",
      system: "Android",
      to: before,
      seen: null,
    });
    expect(await rows("SELECT build, day FROM app_minimums")).toEqual([before]);
    expect(await history()).toHaveLength(3);
  });

  it("saves the value and its history together or not at all", async () => {
    await runInDurableObject(directory(), (_, { storage }) =>
      storage.sql.exec(
        "CREATE TRIGGER no_history BEFORE INSERT ON platform_audit BEGIN SELECT RAISE(ABORT, 'no'); END",
      ),
    );
    await runInDurableObject(directory(), (instance) => {
      expect(() =>
        instance.platformSetMinimum({
          operatorId: OPERATOR,
          app: "Stride",
          system: "Android",
          to: { build: 1001, day: null },
          seen: null,
          released: 1050,
        }),
      ).toThrow();
    });
    expect(await rows("SELECT * FROM app_minimums")).toEqual([]);
    await runInDurableObject(directory(), (_, { storage }) =>
      storage.sql.exec("DROP TRIGGER no_history"),
    );
  });
});

describe("the newest iOS build", () => {
  const ua = (build: number) =>
    `Mozilla/5.0 SharpenBuild/${build} SharpenAuth/2 SharpenNative/1 iOS Stride`;
  const seen = () => rows("SELECT app, build FROM app_seen_builds");

  it("is the highest the administrator has used, released builds only", async () => {
    await (await operator("200000000000000002", ua(9000))).read();
    await (await operator(OPERATOR, ua(1))).read();
    expect(await seen()).toEqual([]);
    await (await operator(OPERATOR, ua(1042))).read();
    await vi.waitFor(async () =>
      expect(await seen()).toEqual([{ app: "Stride", build: 1042 }]),
    );
    await directory().platformSeeBuild("Stride", 1040);
    expect(await seen()).toEqual([{ app: "Stride", build: 1042 }]);
  });

  it("can be put right by hand, with its history", async () => {
    const admin = await operator();
    await directory().platformSeeBuild("Stride", 9999);
    const path = "/api/platform/apps/newest";
    const stale = await admin.post(
      { app: "Stride", build: 1042, seen: 1 },
      path,
    );
    expect(stale.status).toBe(409);
    await admin.post({ app: "Stride", build: 1042, seen: 9999 }, path);
    expect(await seen()).toEqual([{ app: "Stride", build: 1042 }]);
    expect(await history()).toMatchObject([{ action: "app-newest" }]);
  });
});

describe("reading the setting", () => {
  const stored = (day: string | null) =>
    runInDurableObject(directory(), (_, { storage }) => {
      storage.sql.exec(
        "INSERT INTO app_minimums (app, system, build, day) VALUES ('Stride', 'iOS', 1020, ?)",
        day,
      );
    });
  const broken = (read: () => Promise<unknown>) =>
    ({
      WORKSHOPS: { getByName: () => ({ platformMinimums: read }) },
    }) as unknown as Env;

  it("starts on the day, in Los Angeles", async () => {
    await stored("2027-01-12");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2027-01-12T07:59:59Z"));
    expect(await oldestBuild(bindings, "Stride", "iOS")).toBeNull();
    expect(await updateBy(bindings, "Stride", "iOS", 1019)).toBe("2027-01-12");
    expect(await updateBy(bindings, "Stride", "iOS", null)).toBe("2027-01-12");
    expect(await updateBy(bindings, "Stride", "iOS", 1020)).toBeNull();
    expect(await updateBy(bindings, "Rally", "iOS", 1)).toBeNull();
    vi.setSystemTime(Date.parse("2027-01-12T08:00:00Z"));
    expect(await oldestBuild(bindings, "Stride", "iOS")).toBe(1020);
    expect(await updateBy(bindings, "Stride", "iOS", 1019)).toBeNull();
  });

  it("is read once, and keeps the last value when a read fails", async () => {
    const row = { app: "Stride", system: "iOS", build: 1020, day: null };
    const read = vi.fn(async () => [row]);
    expectLogs("app_minimums_unread");
    vi.useFakeTimers({ toFake: ["Date"] });
    const answers = await Promise.all([
      oldestBuild(broken(read), "Stride", "iOS"),
      oldestBuild(broken(read), "Stride", "iOS"),
    ]);
    expect(answers).toEqual([1020, 1020]);
    expect(read).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    const fails = async () => {
      throw new Error("down");
    };
    expect(await oldestBuild(broken(fails), "Stride", "iOS")).toBe(1020);
  });

  it("lets people in when it cannot be read or is slow", async () => {
    expectLogs("app_minimums_unread");
    // The wait for a slow read is a real one.
    vi.useRealTimers();
    const fails = async () => {
      throw new Error("down");
    };
    expect(await oldestBuild(broken(fails), "Stride", "iOS")).toBeNull();
    forgetMinimums();
    let answer = (_: unknown[]) => {};
    const slow = () =>
      new Promise<unknown[]>((done) => {
        answer = done;
      });
    expect(await oldestBuild(broken(slow), "Stride", "iOS")).toBeNull();
    // Let the read end, so the test run does not wait for it.
    answer([]);
  });
});

describe("the Update by notice", () => {
  const shell = (build: number, rest = "iOS Stride") =>
    `Mozilla/5.0 SharpenBuild/${build} SharpenNative/1 ${rest}`;
  const ask = async (ua: string) => {
    const response = await worker.fetch(
      new Request("https://stride.sharpen.here/api/app-update", {
        headers: { "User-Agent": ua },
      }),
      bindings,
      createExecutionContext(),
    );
    return response.status === 200
      ? ((await response.json()) as { by: string | null; href: string })
      : response.status;
  };

  it("tells only an app that will be too old, and where to update", async () => {
    await runInDurableObject(directory(), (_, { storage }) => {
      storage.sql.exec(
        "INSERT INTO app_minimums (app, system, build, day) VALUES ('Stride', 'iOS', 1020, '2031-01-12')",
      );
    });
    expect(await ask(shell(1019))).toMatchObject({
      by: "2031-01-12",
      href: expect.stringContaining("testflight"),
    });
    expect(await ask(shell(1020))).toMatchObject({ by: null });
    expect(await ask(shell(1019, "iOS Rally"))).toMatchObject({ by: null });
    expect(await ask(shell(1019, "Android Stride play"))).toMatchObject({
      by: null,
    });
    expect(await ask("Mozilla/5.0")).not.toBeTypeOf("object");
  });
});

describe("a setting that cannot be read", () => {
  const given = (read: () => Promise<unknown>) => {
    forgetMinimums();
    return {
      WORKSHOPS: { getByName: () => ({ platformMinimums: read }) },
    } as unknown as Env;
  };
  const row = (build: unknown, day: unknown = null) => [
    { app: "Stride", system: "iOS", build, day },
  ];
  const oldest = (read: () => Promise<unknown>) =>
    oldestBuild(given(read), "Stride", "iOS");

  it("stops nobody", async () => {
    expect(await oldest(async () => row(1005))).toBe(1005);
    for (const build of [undefined, Number.NaN, "7", 0, -1, 1.5, 1e20])
      expect(await oldest(async () => row(build)), String(build)).toBeNull();
    for (const answer of [undefined, {}, "{broken", [null], row(5, "soon")])
      expect(await oldest(async () => answer)).toBeNull();
    expectLogs("app_minimums_unread");
    expect(
      await oldest(async () => {
        throw new Error("gone");
      }),
    ).toBeNull();
  });

  it("is not waited for beyond a second", async () => {
    vi.useFakeTimers();
    let end = (_rows: unknown[]) => {};
    const answer = oldest(
      () =>
        new Promise<unknown[]>((done) => {
          end = done;
        }),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(await answer).toBeNull();
    end([]);
    forgetMinimums();
  });
});

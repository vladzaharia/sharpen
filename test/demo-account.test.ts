import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Args,
  type Deps,
  insertUserStatement,
  type Keychain,
  listStatement,
  parseArgs,
  productionExec,
  rowsFromCf,
  runCommand,
  type Statement,
  setCredentialStatements,
} from "../scripts/demo-account.ts";
import { accountsContext } from "../src/accounts";
import { PLACEHOLDER_EMAIL_DOMAIN } from "../src/accounts/lifetimes";
import { verifyPassword } from "../src/accounts/password";
import { HANDOFF_PATH, handoffDestination, loginSession } from "../src/auth";
import type { Env } from "../src/env";
import worker from "../src/index";
import { outbound } from "./setup";

const auth = "https://auth.sharpen.here";
const bindings = { ...env } as unknown as Env;
const name = "review@sharpen.here";
const SERVICE = "here.sharpen.testflight-review";

let calls = 0;
async function signIn(username: string, password: string) {
  calls += 1;
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`${auth}/signin`, {
      method: "POST",
      headers: {
        Origin: auth,
        "Sec-Fetch-Site": "same-origin",
        "CF-Connecting-IP": `203.0.113.${calls}`,
      },
      body: new URLSearchParams({ username, password, next: "/apps/player" }),
    }),
    bindings,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

/** The script's executor over the test database: one D1 batch, like a production call. */
const exec: Deps["exec"] = async (statements) =>
  (
    await env.ACCOUNTS.batch(
      statements.map(({ sql, params }) =>
        env.ACCOUNTS.prepare(sql).bind(...params),
      ),
    )
  ).map((result) => result.results as Record<string, unknown>[]);

function harness(
  items: Record<string, { account: string; password: string }> = {},
) {
  const lines = { out: [] as string[], err: [] as string[] };
  const stored: Record<string, { account: string; password: string }> = {
    ...items,
  };
  const keychain: Keychain = {
    account: (service) => stored[service]?.account ?? "",
    read: (service) => stored[service]?.password ?? "",
    store: (service, account, password) => {
      stored[service] = { account, password };
    },
  };
  const deps: Deps = {
    exec,
    keychain,
    out: (line) => lines.out.push(line),
    err: (line) => lines.err.push(line),
  };
  return { deps, lines, stored };
}

const run = (argv: string[], deps: Deps) => {
  const args = parseArgs(argv);
  if (typeof args === "string") throw new Error(args);
  return runCommand(args, deps);
};

const passwordOf = (lines: string[]) =>
  lines.join("\n").match(/Password: (\S{32})/)?.[1] ?? "";

async function userId(username: string) {
  return (
    await env.ACCOUNTS.prepare('select "id" from "user" where "username" = ?')
      .bind(username)
      .first<{ id: string }>()
  )?.id as string;
}

async function startSession(username: string, password: string) {
  const response = await signIn(username, password);
  expect(response.status).toBe(303);
}

const sessions = async (id: string) =>
  (
    await env.ACCOUNTS.prepare(
      'select count(*) as n from "session" where "userId" = ?',
    )
      .bind(id)
      .first<{ n: number }>()
  )?.n;

async function person() {
  const { internalAdapter } = await accountsContext(bindings, auth);
  return internalAdapter.createUser(
    {
      name: "Skater",
      email: `100000000000000777@${PLACEHOLDER_EMAIL_DOMAIN}`,
      emailVerified: false,
      username: "skater@sharpen.here",
      discordId: "100000000000000777",
      kind: "person",
    },
    { method: "oauth", oauth: { providerId: "discord" } },
  );
}

beforeEach(() => {
  vi.setSystemTime(new Date("2027-03-12T17:30:00-08:00"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => expect(outbound).not.toHaveBeenCalled());

describe("the demo-account script", () => {
  it("create prints the password once and the account signs in through the app", async () => {
    const { deps, lines } = harness();
    expect(await run(["create", name], deps)).toBe(0);
    const password = passwordOf(lines.out);
    expect(password).toMatch(/^[A-Za-z0-9_-]{32}$/);
    await startSession(name, password);
    expect((await signIn(name, `${password}x`)).status).toBe(401);
    const stored = await env.ACCOUNTS.prepare(
      'select "kind", "email", "disabledAt", "discordId" from "user" where "username" = ?',
    )
      .bind(name)
      .first();
    expect(stored).toEqual({
      kind: "demo",
      email: name,
      disabledAt: null,
      discordId: null,
    });
    expect(await run(["create", name], deps)).toBe(1);
  });

  it("create lower-cases the username and keeps the password out of the output with --keychain", async () => {
    const { deps, lines, stored } = harness();
    expect(
      await run(["create", "Review@Sharpen.Here", "--keychain", "svc"], deps),
    ).toBe(0);
    const password = stored.svc?.password ?? "";
    expect(stored.svc?.account).toBe(name);
    expect(password).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(lines.out.join("\n") + lines.err.join("\n")).not.toContain(password);
    await startSession(name, password);
  });

  it("adopt is idempotent and never writes the password to stdout or stderr", async () => {
    const secret = crypto.randomUUID();
    const { deps, lines } = harness({
      [SERVICE]: { account: name, password: secret },
    });
    const spies = [
      vi.spyOn(process.stdout, "write"),
      vi.spyOn(process.stderr, "write"),
      vi.spyOn(console, "log"),
      vi.spyOn(console, "error"),
    ];
    expect(await run(["adopt", "--keychain", SERVICE], deps)).toBe(0);
    const id = await userId(name);
    await startSession(name, secret);
    expect(await run(["adopt", "--keychain", SERVICE], deps)).toBe(0);
    expect(await userId(name)).toBe(id);
    const count = await env.ACCOUNTS.prepare(
      'select count(*) as n from "account" where "userId" = ?',
    )
      .bind(id)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
    await startSession(name, secret);
    const all =
      lines.out.join("\n") +
      lines.err.join("\n") +
      spies.map((spy) => JSON.stringify(spy.mock.calls)).join("");
    expect(all).not.toContain(secret);
    // A changed keychain value is the password afterwards.
    const changed = crypto.randomUUID();
    const again = harness({ [SERVICE]: { account: name, password: changed } });
    expect(await run(["adopt", "--keychain", SERVICE], again.deps)).toBe(0);
    expect((await signIn(name, secret)).status).toBe(401);
    await startSession(name, changed);
  });

  it("reset ends the sessions and the old password stops working", async () => {
    const { deps, lines } = harness();
    await run(["create", name], deps);
    const old = passwordOf(lines.out);
    await startSession(name, old);
    const id = await userId(name);
    expect(await sessions(id)).toBe(1);
    lines.out.length = 0;
    expect(await run(["reset", name], deps)).toBe(0);
    const fresh = passwordOf(lines.out);
    expect(fresh).not.toBe(old);
    expect(await sessions(id)).toBe(0);
    expect((await signIn(name, old)).status).toBe(401);
    await startSession(name, fresh);
  });

  it("disable blocks sign-in and ends sessions; enable restores", async () => {
    const { deps, lines } = harness();
    await run(["create", name], deps);
    const password = passwordOf(lines.out);
    await startSession(name, password);
    const id = await userId(name);
    expect(await run(["disable", name], deps)).toBe(0);
    expect(await sessions(id)).toBe(0);
    expect((await signIn(name, password)).status).toBe(401);
    expect(await sessions(id)).toBe(0);
    lines.out.length = 0;
    await run(["list"], deps);
    expect(lines.out.join("\n")).toMatch(
      /review@sharpen\.here {2}2027-03-13 {2}disabled {2}0 sessions/,
    );
    expect(await run(["enable", name], deps)).toBe(0);
    await startSession(name, password);
    lines.out.length = 0;
    await run(["list"], deps);
    expect(lines.out.join("\n")).toMatch(/enabled {2}1 session$/);
    expect(lines.out.join("\n")).not.toContain(password);
    expect(lines.out.join("\n")).not.toContain("pbkdf2");
  });

  it("refuses a person in every command and changes nothing", async () => {
    const skater = await person();
    const { deps, lines, stored } = harness({
      [SERVICE]: { account: "skater@sharpen.here", password: "x".repeat(32) },
    });
    const before = JSON.stringify(
      await env.ACCOUNTS.prepare('select * from "user"').all(),
    );
    for (const argv of [
      ["create", "skater@sharpen.here"],
      ["reset", "skater@sharpen.here"],
      ["disable", "skater@sharpen.here"],
      ["enable", "skater@sharpen.here"],
      ["adopt", "--keychain", SERVICE],
    ])
      expect(await run(argv, deps), argv.join(" ")).toBe(1);
    expect(lines.err.length).toBe(5);
    expect(Object.keys(stored)).toEqual([SERVICE]);
    expect(
      JSON.stringify(await env.ACCOUNTS.prepare('select * from "user"').all()),
    ).toBe(before);
    expect(await sessions(skater.id)).toBe(0);
    lines.out.length = 0;
    await run(["list"], deps);
    expect(lines.out).toEqual(["No demo accounts."]);
  });

  it("adopt refuses a keychain password shorter than 24 characters and changes nothing", async () => {
    const { deps, lines } = harness({
      [SERVICE]: { account: name, password: "x".repeat(23) },
    });
    expect(await run(["adopt", "--keychain", SERVICE], deps)).toBe(1);
    expect(lines.err.join("\n")).toContain("at least 24");
    expect(await userId(name)).toBeUndefined();
    const ok = harness({
      [SERVICE]: { account: name, password: "x".repeat(24) },
    });
    expect(await run(["adopt", "--keychain", SERVICE], ok.deps)).toBe(0);
  });

  it("refuses a username made from a person's placeholder address, in the script and at sign-in", async () => {
    const placeholder = `100000000000000777@${PLACEHOLDER_EMAIL_DOMAIN}`;
    const { deps } = harness();
    expect(await run(["create", placeholder], deps)).toBe(1);
    expect(await run(["create", placeholder.toUpperCase()], deps)).toBe(1);
    const created = await person();
    expect((await signIn(placeholder, "p".repeat(32))).status).toBe(401);
    expect(await sessions(created.id)).toBe(0);
  });

  it("a demo sign-in from the form lands on Auth first and never redirects off its origin", async () => {
    const { deps, lines } = harness();
    expect(await run(["create", name], deps)).toBe(0);
    const response = await signIn(name, passwordOf(lines.out));
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(HANDOFF_PATH);
    // A browser's jar: a cookie is its name, domain and path; a later one replaces it and an empty value deletes it.
    const jar = new Map<string, string>();
    for (const line of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split(";").map((p) => p.trim());
      const at = pair.indexOf("=");
      const scope = attributes.filter((a) => /^(domain|path)=/i.test(a));
      const id = [pair.slice(0, at), ...scope].join(";");
      if (pair.slice(at + 1)) jar.set(id, pair);
      else jar.delete(id);
    }
    const cookie = [...jar.values()].join("; ");
    const request = new Request(auth + HANDOFF_PATH, {
      headers: { Cookie: cookie },
    });
    const session = await loginSession(request, bindings);
    expect(session).not.toBeNull();
    // The form flag keeps the visit on Auth: the form-action 'self' policy refuses a cross-origin redirect after the POST.
    expect(
      session && (await handoffDestination(request, bindings, session))?.form,
    ).toBe(true);
    const visit = await worker.fetch(
      new Request(auth + HANDOFF_PATH, {
        headers: {
          Cookie: cookie,
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
        },
        redirect: "manual",
      }),
      bindings,
      createExecutionContext(),
    );
    const location = visit.headers.get("Location");
    expect(location === null || new URL(location, auth).origin === auth).toBe(
      true,
    );
  });

  it("refuses invalid usernames and unknown accounts", async () => {
    const { deps, lines } = harness();
    for (const bad of ["ab", "a'b@x.here", "a b@x.here", `${"a".repeat(255)}`])
      expect(await run(["create", bad], deps), bad).toBe(1);
    expect(await run(["reset", "nobody@sharpen.here"], deps)).toBe(1);
    expect(lines.err.length).toBe(5);
  });

  it("a production write needs --yes and says what it will do", async () => {
    const { deps, lines } = harness();
    const calls: Statement[][] = [];
    const guarded: Deps = {
      ...deps,
      production: true,
      target: "production database sharpen-accounts (id)",
      exec: async (statements) => {
        calls.push(statements);
        return exec(statements);
      },
    };
    expect(await run(["create", name], guarded)).toBe(1);
    expect(calls).toEqual([]);
    expect(lines.err[0]).toContain("production database sharpen-accounts");
    expect(lines.err[0]).toContain("--yes");
    expect(await run(["list"], guarded)).toBe(0);
    expect(await run(["create", name, "--yes"], guarded)).toBe(0);
  });
});

describe("the demo-account script's pieces", () => {
  it("hashes in Node and Workers agree", async () => {
    // Produced by `node` running the script's own import of src/accounts/password.ts.
    const hash =
      "pbkdf2-sha256$100000$uzLBkMWRs_yWeit7NEdkkw$XGp1hFUaFEHPM62Ym3xhvEJRwNvywjdiXSjxxOeGHmc";
    expect(
      await verifyPassword({
        hash,
        password: "fixture-password-for-parity-test",
      }),
    ).toBe(true);
    expect(await verifyPassword({ hash, password: "another" })).toBe(false);
  });

  it("the SQL builders keep every value out of the SQL text", () => {
    const hostile = 'x\'); drop table "user"; --';
    const statements: Statement[] = [
      listStatement(hostile),
      insertUserStatement(hostile, hostile, hostile),
      ...setCredentialStatements(hostile, hostile, hostile, hostile),
    ];
    for (const { sql, params } of statements) {
      expect(sql).not.toContain("drop table");
      expect(sql).not.toContain(hostile);
      expect((sql.match(/\?/g) ?? []).length).toBe(params.length);
      expect(params.every((p) => p === hostile)).toBe(true);
    }
  });

  it("parses arguments", () => {
    const ok = (argv: string[]) => parseArgs(argv) as Args;
    expect(ok(["create", "a@b.cc", "--keychain", "svc"])).toEqual({
      command: "create",
      username: "a@b.cc",
      local: false,
      yes: false,
      keychain: "svc",
    });
    expect(ok(["list", "--local", "--origin", "http://x:1"])).toMatchObject({
      local: true,
      origin: "http://x:1",
    });
    expect(ok(["reset", "a@b.cc", "--yes"]).yes).toBe(true);
    for (const bad of [
      [],
      ["nope"],
      ["create"],
      ["adopt"],
      ["adopt", "--keychain", "s", "a@b.cc"],
      ["create", "a@b.cc", "b@b.cc"],
      ["create", "a@b.cc", "--origin", "http://x"],
      ["disable", "a@b.cc", "--keychain", "s"],
      ["list", "--wat"],
      ["create", "a@b.cc", "--keychain"],
    ])
      expect(typeof parseArgs(bad), bad.join(" ")).toBe("string");
  });

  it("reads cf d1 query output and sends the batch as JSON", () => {
    expect(rowsFromCf('[{"results":[{"id":"1"}]},{"results":[]}]', 2)).toEqual([
      [{ id: "1" }],
      [],
    ]);
    expect(rowsFromCf('{"result":[{"results":[{"id":"1"}]}]}', 2)).toEqual([
      [{ id: "1" }],
      [],
    ]);
    const seen: string[][] = [];
    const exec = productionExec(
      "db-id",
      (args) => {
        seen.push(args);
        return "[]";
      },
      async () => {
        throw new Error("A read stages no file.");
      },
    );
    const statement = { sql: "select ?", params: ["it's"] };
    return exec([statement]).then(() => {
      expect(seen[0]?.slice(0, 3)).toEqual(["d1", "query", "db-id"]);
      expect(JSON.parse(seen[0]?.[4] ?? "")).toEqual([statement]);
    });
  });

  it("sends a write that carries a password hash in a private file, never in the arguments", async () => {
    const hash = "pbkdf2-sha256$100000$c2FsdA$aGFzaC1vZi10aGUtcGFzc3dvcmQ";
    const seen: string[][] = [];
    const staged: string[] = [];
    let removed = 0;
    const exec = productionExec(
      "db-id",
      (args) => {
        seen.push(args);
        return "";
      },
      async (sql) => {
        staged.push(sql);
        return {
          dir: "/private/dir",
          remove: () => {
            removed += 1;
          },
        };
      },
    );
    const written = await exec(
      setCredentialStatements("u1", "a1", hash, "2027-03-12T00:00:00.000Z"),
    );
    expect(written).toEqual([[], []]);
    expect(removed).toBe(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.join(" ")).not.toContain(hash);
    expect(seen[0]?.slice(0, 5)).toEqual([
      "d1",
      "migrations",
      "apply",
      "db-id",
      "--dir",
    ]);
    expect(seen[0]?.[5]).toBe("/private/dir");
    expect(staged[0]).toContain(`'${hash}'`);
    expect(staged[0]).not.toContain("?");
    const quoted = productionExec(
      "db-id",
      () => "",
      async (sql) => {
        staged.push(sql);
        return { dir: "d", remove: () => undefined };
      },
    );
    await quoted([{ sql: "update t set a = ?", params: ["it's"] }]);
    expect(staged.at(-1)).toContain("'it''s'");
  });

  it("removes the private file even when the CLI fails", async () => {
    let removed = 0;
    const exec = productionExec(
      "db-id",
      () => {
        throw new Error("cf failed");
      },
      async () => ({
        dir: "d",
        remove: () => {
          removed += 1;
        },
      }),
    );
    await expect(
      exec([{ sql: "delete from t where a = ?", params: ["x"] }]),
    ).rejects.toThrow("cf failed");
    expect(removed).toBe(1);
  });

  it("the real stage writes the file in its own directory and removes both", async () => {
    const { privateStage } = await import("../scripts/demo-account.ts");
    const fs = await import("node:fs");
    const staged = await privateStage("select 1;\n");
    const [file] = fs.readdirSync(staged.dir);
    expect(fs.readFileSync(`${staged.dir}/${file}`, "utf8")).toBe(
      "select 1;\n",
    );
    staged.remove();
    expect(fs.existsSync(staged.dir)).toBe(false);
  });
});

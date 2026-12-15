// Operator script for demo accounts (internal use and app store review).
// `npm run demo-account -- <command> [username] [--local [--origin URL]] [--yes] [--keychain <service>]`
// Commands: list, create, adopt, reset, disable, enable. Nothing here prints an existing password or hash.
// Node-only modules load lazily inside the functions that need them, so the Workers test runtime can import this file.
import { generatePassword, hashPassword } from "../src/accounts/password.ts";
import { isDemoUsername } from "../src/accounts/username.ts";
import { ACCOUNTS_DATABASE, databaseIdFrom } from "./deploy-accounts.ts";

export type Row = Record<string, unknown>;
export interface Statement {
  sql: string;
  params: string[];
}
/** Runs the statements in order (in one transaction where the target allows) and returns each one's rows. */
export type Exec = (statements: Statement[]) => Promise<Row[][]>;
export interface Keychain {
  /** The account attribute of the item for this service. */
  account(service: string): string;
  read(service: string, account: string): string;
  store(service: string, account: string, secret: string): void;
}
export interface Deps {
  exec: Exec;
  keychain: Keychain;
  out: (line: string) => void;
  err: (line: string) => void;
  now?: () => Date;
  /** Where the writes go, named in the plan a production write prints. */
  target?: string;
  /** Production writes need --yes. */
  production?: boolean;
}

export type Command =
  | "list"
  | "create"
  | "adopt"
  | "reset"
  | "disable"
  | "enable";
export interface Args {
  command: Command;
  username?: string;
  local: boolean;
  origin?: string;
  yes: boolean;
  keychain?: string;
}

const COMMANDS: readonly string[] = [
  "list",
  "create",
  "adopt",
  "reset",
  "disable",
  "enable",
];
/** The shortest password adopt takes from the keychain. */
const MIN_PASSWORD = 24;
const NEEDS_USERNAME = ["create", "reset", "disable", "enable"];

export function parseArgs(argv: string[]): Args | string {
  const [command, ...rest] = argv;
  if (!command || !COMMANDS.includes(command))
    return `Use one of: ${COMMANDS.join(", ")}.`;
  const args: Args = {
    command: command as Command,
    local: false,
    yes: false,
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i] as string;
    if (arg === "--local") args.local = true;
    else if (arg === "--yes") args.yes = true;
    else if (arg === "--origin" || arg === "--keychain") {
      i += 1;
      const value = rest[i];
      if (!value || value.startsWith("--")) return `${arg} needs a value.`;
      if (arg === "--origin") args.origin = value;
      else args.keychain = value;
    } else if (arg.startsWith("--")) return `Unknown option ${arg}.`;
    else if (args.username === undefined) args.username = arg;
    else return `Unexpected argument ${arg}.`;
  }
  if (args.origin && !args.local) return "--origin only works with --local.";
  if (NEEDS_USERNAME.includes(args.command) && !args.username)
    return `${args.command} needs a username.`;
  if (args.command === "adopt" && !args.keychain)
    return "adopt needs --keychain <service>.";
  if (args.command === "adopt" && args.username)
    return "adopt takes the username from the keychain item.";
  if (args.command === "list" && (args.username || args.keychain))
    return "list takes no username or keychain.";
  if (
    args.keychain &&
    args.command !== "create" &&
    args.command !== "adopt" &&
    args.command !== "reset"
  )
    return `${args.command} does not use --keychain.`;
  return args;
}

// Every value reaches the database as a parameter, never inside the SQL text.
const DEMO_BY_USERNAME = (username: string): Statement => ({
  sql: 'select "id", "kind", "username" from "user" where "username" = ? or "email" = ?',
  params: [username, username],
});

export const listStatement = (now: string): Statement => ({
  sql: 'select u."username", u."createdAt", u."disabledAt", (select count(*) from "session" s where s."userId" = u."id" and s."expiresAt" > ?) as "sessions" from "user" u where u."kind" = \'demo\' order by u."createdAt", u."username"',
  params: [now],
});

export const insertUserStatement = (
  id: string,
  username: string,
  now: string,
): Statement => ({
  sql: 'insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt", "username", "displayUsername", "kind") values (?, \'Demo\', ?, 0, ?, ?, ?, ?, \'demo\')',
  params: [id, username, now, now, username, username],
});

export const setCredentialStatements = (
  userId: string,
  accountId: string,
  hash: string,
  now: string,
): Statement[] => [
  {
    sql: 'delete from "account" where "userId" = ? and "providerId" = \'credential\'',
    params: [userId],
  },
  {
    sql: 'insert into "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt") values (?, ?, \'credential\', ?, ?, ?, ?)',
    params: [accountId, userId, userId, hash, now, now],
  },
];

export const endSessionsStatement = (userId: string): Statement => ({
  sql: 'delete from "session" where "userId" = ?',
  params: [userId],
});

export const setDisabledStatement = (
  userId: string,
  disabledAt: string | null,
  now: string,
): Statement =>
  disabledAt === null
    ? {
        sql: 'update "user" set "disabledAt" = null, "updatedAt" = ? where "id" = ?',
        params: [now, userId],
      }
    : {
        sql: 'update "user" set "disabledAt" = ?, "updatedAt" = ? where "id" = ?',
        params: [disabledAt, now, userId],
      };

/** Deliver a generated password once: into the keychain, or onto the terminal. */
function deliver(
  deps: Deps,
  args: Args,
  username: string,
  password: string,
): void {
  if (args.keychain) {
    deps.keychain.store(args.keychain, username, password);
    deps.out(`Stored the password in the keychain item ${args.keychain}.`);
  } else deps.out(`Password: ${password}`);
}

async function find(
  deps: Deps,
  username: string,
): Promise<{ id: string; kind: string } | null> {
  const [rows] = await deps.exec([DEMO_BY_USERNAME(username)]);
  const row = rows?.[0];
  return row ? { id: String(row.id), kind: String(row.kind) } : null;
}

async function listAccounts(deps: Deps, now: string): Promise<number> {
  const [rows] = await deps.exec([listStatement(now)]);
  if (!rows?.length) deps.out("No demo accounts.");
  for (const row of rows ?? [])
    deps.out(
      [
        String(row.username),
        String(row.createdAt).slice(0, 10),
        row.disabledAt ? "disabled" : "enabled",
        `${Number(row.sessions)} ${Number(row.sessions) === 1 ? "session" : "sessions"}`,
      ].join("  "),
    );
  return 0;
}

/** Runs one command. Returns the exit code. */
export async function runCommand(args: Args, deps: Deps): Promise<number> {
  const now = (deps.now?.() ?? new Date()).toISOString();
  if (args.command === "list") return listAccounts(deps, now);

  let username = args.username?.toLowerCase();
  let adopted: string | undefined;
  if (args.command === "adopt") {
    const service = args.keychain as string;
    username = deps.keychain.account(service).toLowerCase();
  }
  if (!username || !isDemoUsername(username)) {
    deps.err("That username is not allowed.");
    return 1;
  }
  if (deps.production && !args.yes) {
    deps.err(
      `This would ${args.command} the demo account ${username} on ${deps.target ?? "production"}. Run it again with --yes to do it.`,
    );
    return 1;
  }
  if (deps.production)
    deps.out(
      `Running ${args.command} for ${username} on ${deps.target ?? "production"}.`,
    );

  const existing = await find(deps, username);
  if (existing && existing.kind !== "demo") {
    deps.err(`${username} is not a demo account. Nothing changed.`);
    return 1;
  }
  const exists = existing?.id;

  if (args.command === "create" || args.command === "adopt") {
    if (args.command === "create" && exists) {
      deps.err(`${username} already exists. Use reset to change its password.`);
      return 1;
    }
    if (args.command === "adopt") {
      adopted = deps.keychain.read(args.keychain as string, username);
      if (!adopted) {
        deps.err("The keychain item has no password.");
        return 1;
      }
      if (adopted.length < MIN_PASSWORD) {
        deps.err(
          `The keychain password needs at least ${MIN_PASSWORD} characters.`,
        );
        return 1;
      }
    }
    const password = adopted ?? generatePassword();
    // Stored before the database write: a lost write is retried with the same password, a lost password would need a reset.
    if (args.command === "create") deliver(deps, args, username, password);
    const id = exists ?? crypto.randomUUID();
    await deps.exec([
      ...(exists ? [] : [insertUserStatement(id, username, now)]),
      ...setCredentialStatements(
        id,
        crypto.randomUUID(),
        await hashPassword(password),
        now,
      ),
    ]);
    deps.out(
      args.command === "adopt"
        ? `Adopted ${username} from the keychain item ${args.keychain}.`
        : `Created ${username}.`,
    );
    return 0;
  }

  if (!exists) {
    deps.err(`${username} is not a demo account. Nothing changed.`);
    return 1;
  }
  if (args.command === "reset") {
    const password = generatePassword();
    deliver(deps, args, username, password);
    await deps.exec([
      ...setCredentialStatements(
        exists,
        crypto.randomUUID(),
        await hashPassword(password),
        now,
      ),
      endSessionsStatement(exists),
    ]);
    deps.out(`Reset ${username} and ended its sessions.`);
    return 0;
  }
  if (args.command === "disable") {
    await deps.exec([
      setDisabledStatement(exists, now, now),
      endSessionsStatement(exists),
    ]);
    deps.out(`Disabled ${username} and ended its sessions.`);
    return 0;
  }
  await deps.exec([setDisabledStatement(exists, null, now)]);
  deps.out(`Enabled ${username}.`);
  return 0;
}

/** The local preview's database through its storage endpoint, as scripts/local-accounts.mjs does. Statements run one by one there. */
export function localExec(origin: string): Exec {
  const base = `${origin.replace(/\/$/, "")}/cdn-cgi/local/explorer/api/d1/database`;
  return async (statements) => {
    const list = (await (await fetch(base)).json()) as {
      result: { name: string; uuid: string }[];
    };
    const accounts = list.result.find(({ name }) => name === "ACCOUNTS");
    if (!accounts) throw new Error("The preview has no ACCOUNTS database.");
    const results: Row[][] = [];
    for (const { sql, params } of statements) {
      const response = await fetch(`${base}/${accounts.uuid}/raw`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sql, params }),
      });
      const body = (await response.json()) as {
        success: boolean;
        errors?: unknown;
        result: { results: { columns: string[]; rows: unknown[][] } }[];
      };
      if (!body.success)
        throw new Error(
          `Local accounts query failed: ${JSON.stringify(body.errors)}`,
        );
      const { columns, rows } = body.result[0]?.results ?? {
        columns: [],
        rows: [],
      };
      results.push(
        rows.map((row) =>
          Object.fromEntries(columns.map((name, i) => [name, row[i]])),
        ),
      );
    }
    return results;
  };
}

/** Rows out of the `cf d1 query` JSON, whether it prints the API envelope or the bare results. */
export function rowsFromCf(output: string, count: number): Row[][] {
  let parsed: unknown = JSON.parse(output);
  if (parsed && typeof parsed === "object" && "result" in parsed)
    parsed = (parsed as { result: unknown }).result;
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const sets = items.map((item) => {
    const results = (item as { results?: unknown })?.results;
    return Array.isArray(results) ? (results as Row[]) : [];
  });
  while (sets.length < count) sets.push([]);
  return sets;
}

/** A private directory holding one migration file, removed by `remove`. */
export interface Staged {
  dir: string;
  remove(): void;
}
/** Writes SQL to a file only its owner can read, in a directory only its owner can enter. */
export type Stage = (sql: string) => Promise<Staged>;

const isRead = ({ sql }: Statement) => /^\s*select\b/i.test(sql);
/** The statement with its parameters written in as SQL literals, for a file the CLI reads. */
function literal({ sql, params }: Statement): string {
  let at = 0;
  const text = sql.replace(/\?/g, () => {
    const value = params[at++];
    if (value === undefined) throw new Error("A parameter is missing.");
    return `'${value.replaceAll("'", "''")}'`;
  });
  if (at !== params.length) throw new Error("A parameter is unused.");
  return text;
}

/**
 * The production database through the `cf` CLI. Reads carry only the username and the time, so they go as `--batch` JSON.
 * Writes carry the password hash, and `cf d1 query` takes only its argument, which `ps` shows; they go through a private migration file instead, in their own table, one transaction per call. Needs `cf auth login`.
 */
export function productionExec(
  databaseId: string,
  run: (args: string[]) => string,
  stage: Stage,
): Exec {
  return async (statements) => {
    if (statements.every(isRead))
      return rowsFromCf(
        run([
          "d1",
          "query",
          databaseId,
          "--batch",
          JSON.stringify(statements),
          "--quiet",
        ]),
        statements.length,
      );
    if (statements.some(isRead))
      throw new Error("A write batch reads nothing.");
    const staged = await stage(`${statements.map(literal).join(";\n")};\n`);
    try {
      run([
        "d1",
        "migrations",
        "apply",
        databaseId,
        "--dir",
        staged.dir,
        "--table",
        RUNS_TABLE,
      ]);
    } finally {
      staged.remove();
    }
    return statements.map(() => []);
  };
}

/** Where the CLI records the one-off files it applied for the operator script. */
const RUNS_TABLE = "demo_account_runs";

/** A private directory under the system's temp directory, with the SQL in a file named for this run. */
export const privateStage: Stage = async (sql) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "demo-account-"));
  try {
    writeFileSync(join(dir, `${Date.now()}_${crypto.randomUUID()}.sql`), sql, {
      mode: 0o600,
    });
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
};

/** Quotes a value for the one line `security -i` reads. Usernames and generated passwords never need it; a service name might. */
const quoted = (value: string) =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** The macOS login keychain through `security`. The password goes to `security -i` on stdin, so it is not in the process arguments that `ps` shows. */
export async function securityKeychain(): Promise<Keychain> {
  const { execFileSync } = await import("node:child_process");
  const security = (args: string[], input?: string) =>
    execFileSync("security", args, {
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
    });
  return {
    account(service) {
      const attributes = security(["find-generic-password", "-s", service]);
      const match = /"acct"<blob>="((?:[^"\\]|\\.)*)"/.exec(attributes);
      if (!match?.[1]) throw new Error("The keychain item has no account.");
      return match[1];
    },
    read(service, account) {
      return security([
        "find-generic-password",
        "-s",
        service,
        "-a",
        account,
        "-w",
      ]).replace(/\n$/, "");
    },
    store(service, account, secret) {
      security(
        ["-i"],
        `add-generic-password -U -s ${quoted(service)} -a ${quoted(account)} -w ${quoted(secret)}\n`,
      );
    },
  };
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    console.error(args);
    return 1;
  }
  const { execFileSync } = await import("node:child_process");
  const cf = (cfArgs: string[]) =>
    execFileSync("cf", cfArgs, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    });
  let exec: Exec;
  let target: string;
  if (args.local) {
    const origin =
      args.origin ?? process.env.PREVIEW_ORIGIN ?? "http://localhost:5173";
    exec = localExec(origin);
    target = `the local preview at ${origin}`;
  } else {
    const id = databaseIdFrom(
      cf([
        "d1",
        "list",
        "--name",
        ACCOUNTS_DATABASE,
        "--fields",
        "uuid,name",
        "--quiet",
      ]),
      ACCOUNTS_DATABASE,
    );
    exec = productionExec(id, cf, privateStage);
    target = `production database ${ACCOUNTS_DATABASE} (${id})`;
  }
  return runCommand(args, {
    exec,
    keychain: await securityKeychain(),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    target,
    production: !args.local,
  });
}

if (
  typeof process !== "undefined" &&
  process.argv?.[1] === new URL(import.meta.url).pathname
)
  process.exitCode = await main(process.argv.slice(2));

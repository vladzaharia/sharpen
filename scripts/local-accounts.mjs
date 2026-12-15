// Prepares the accounts database of a running local preview (`cf dev`).
// `cf d1 migrations apply --local` cannot address the preview's database: it
// takes only a database ID and the preview's binding has none. The preview's
// own storage endpoint is the one way in.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import { parseEnv } from "node:util";

const MIGRATIONS = new URL("../migrations/accounts/", import.meta.url);

const originOf = (origin) =>
  (origin ?? process.env.PREVIEW_ORIGIN ?? "http://localhost:5173").replace(
    /\/$/,
    "",
  );

async function raw(origin, sql, params = []) {
  const base = `${originOf(origin)}/cdn-cgi/local/explorer/api/d1/database`;
  const list = await (await fetch(base)).json();
  const accounts = list.result.find(({ name }) => name === "ACCOUNTS");
  if (!accounts) throw new Error("The preview has no ACCOUNTS database.");
  const response = await fetch(`${base}/${accounts.uuid}/raw`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql, params }),
  });
  const body = await response.json();
  if (!body.success)
    throw new Error(
      `Local accounts query failed: ${JSON.stringify(body.errors)}`,
    );
  return body.result[0].results.rows;
}

/** Applies every migration in name order that the preview's database has not had yet. */
export async function applyLocal(origin) {
  await raw(
    origin,
    'create table if not exists "local_migrations" ("name" text primary key)',
  );
  const applied = new Set(
    (await raw(origin, 'select "name" from "local_migrations"')).map(
      ([name]) => name,
    ),
  );
  const files = fs
    .readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  if (!applied.size) {
    // A database made before this table existed already has 0001.
    const tables = await raw(
      origin,
      "select name from sqlite_master where type = 'table' and name = 'user'",
    );
    if (tables.length) {
      await raw(origin, 'insert into "local_migrations" ("name") values (?)', [
        files[0],
      ]);
      applied.add(files[0]);
    }
  }
  for (const name of files) {
    if (applied.has(name)) continue;
    await raw(origin, fs.readFileSync(new URL(name, MIGRATIONS), "utf8"));
    await raw(origin, 'insert into "local_migrations" ("name") values (?)', [
      name,
    ]);
  }
}

function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const local = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8") : "";
  const secret = parseEnv(local).SESSION_SECRET;
  if (!secret) throw new Error("Set SESSION_SECRET for the local preview.");
  return secret;
}

/** Signs in a person on the local preview and returns the Cookie pair for browser checks. */
export async function localSession({ discordId, name }, origin) {
  await applyLocal(origin);
  const now = new Date().toISOString();
  let [[userId] = []] = await raw(
    origin,
    'select "id" from "user" where "discordId" = ?',
    [discordId],
  );
  if (!userId) {
    userId = randomUUID();
    await raw(
      origin,
      'insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt", "discordId", "kind") values (?, ?, ?, 0, ?, ?, ?, \'person\')',
      [
        userId,
        name,
        `${discordId}@discord.placeholder.invalid`,
        now,
        now,
        discordId,
      ],
    );
  }
  const token = randomBytes(24).toString("base64url");
  await raw(
    origin,
    'insert into "session" ("id", "expiresAt", "token", "createdAt", "updatedAt", "userId") values (?, ?, ?, ?, ?, ?)',
    [
      randomUUID(),
      new Date(Date.now() + 2_592_000_000).toISOString(),
      token,
      now,
      now,
      userId,
    ],
  );
  const signature = createHmac("sha256", `${sessionSecret()}\0accounts`)
    .update(token)
    .digest("base64");
  return `__Secure-sharpen.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  if (process.argv.includes("--apply")) {
    const at = process.argv.indexOf("--origin");
    await applyLocal(at < 0 ? undefined : process.argv[at + 1]);
    console.log("Account tables are in place.");
  }
}

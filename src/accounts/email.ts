import { constantTimeEqual, generateRandomString } from "better-auth/crypto";
import { base64url, hex } from "../bytes";
import type { Env } from "../env";
import { originOf, ownerOf } from "../hosts";
import { EMAIL_REQUEST_SECONDS, OAUTH_PLACEHOLDER_SUFFIX } from "./lifetimes";
import { type Mail, sendMail } from "./mail";

/** Holds the asking browser's nonce: 43 base64url characters, Max-Age 600. Only its SHA-256 is stored. */
export const EMAIL_BROWSER_COOKIE = "__Host-sharpen_email";
export const CODE_ATTEMPTS = 5;
/** How long a request counts toward the daily limits; cleanup deletes it after this. */
export const EMAIL_REQUEST_KEEP_MS = 86_400_000;

export type EmailPurpose = "sign-in" | "not-linked" | "add";
export interface EmailRequest {
  id: string;
  purpose: EmailPurpose;
  /** The account a sign-in or an add is for; null for not-linked. */
  accountId: string | null;
  /** The address to attach (add, not-linked) until it expires; null for a sign-in. */
  address: string | null;
  /** hex SHA-256 of the asking browser's nonce; null for an add. Compare with `fromBrowser`. */
  browserKey: string | null;
  native: boolean;
  next: string;
  /** ms since epoch. */
  expiresAt: number;
}
type Bound = { browser: string } | { accountId: string };
export type Taken = { request: EmailRequest } | { error: "wrong" | "expired" };

const MINUTE_MS = 60_000;
const LIMITS = {
  addressShort: { count: 3, ms: 15 * MINUTE_MS },
  addressDay: { count: 10, ms: EMAIL_REQUEST_KEEP_MS },
  ip: { count: 20, ms: 10 * MINUTE_MS },
  networkDay: { count: 100, ms: EMAIL_REQUEST_KEEP_MS },
  ipWrongCodes: { count: 30, ms: 10 * MINUTE_MS },
  /** An IPv6 /48 holds many homes, so it gets room for several busy /64s. */
  siteDay: { count: 300, ms: EMAIL_REQUEST_KEEP_MS },
  accountDay: { count: 5, ms: EMAIL_REQUEST_KEEP_MS },
  /** Sign-ins and adds; both send mail someone is waiting for. */
  serviceDay: { count: 1_000, ms: EMAIL_REQUEST_KEEP_MS },
  /** Mail to addresses no account uses. Kept small and apart, so it never uses the share above. */
  notLinkedDay: { count: 200, ms: EMAIL_REQUEST_KEEP_MS },
} as const;

const NONCE = /^[A-Za-z0-9_-]{43}$/;
const TOKEN = /^[A-Za-z0-9]{43}$/;
const LOCAL = /^[^\s@"(),:;<>[\]\\\p{Cc}]{1,64}$/u;
const DOMAIN =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const COLUMNS = `"id","purpose","accountId","address","browserKey","native","next","expiresAt"`;
const encoder = new TextEncoder();

/** A code as it was sent, however it was typed or pasted: spaces and dashes are left out. */
export const plainCode = (typed: string) => typed.replace(/[\s-]/g, "");

/** Lower-cased, NFC, trimmed; null unless it looks like an address, is ≤254 chars, and is not on a placeholder or `sharpen.here` domain. */
export function normalEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const address = input.trim().normalize("NFC").toLowerCase();
  if (address.length > 254) return null;
  const at = address.lastIndexOf("@");
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  if (at < 1 || !LOCAL.test(local) || !DOMAIN.test(domain)) return null;
  if (
    domain.endsWith(OAUTH_PLACEHOLDER_SUFFIX) ||
    domain === "sharpen.here" ||
    domain.endsWith(".sharpen.here")
  )
    return null;
  return address;
}

async function mac(env: Env, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64url(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", key, encoder.encode(message)),
    ),
  );
}

const sha256 = async (value: string) =>
  hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  );

const GMAIL = new Set(["gmail.com", "googlemail.com"]);

/** The rate-limit key: HMAC of the address with any `+tag` removed from the local part. Gmail ignores dots too, and its two domains are one mailbox; only this key does, never the stored address. */
export function addressKey(env: Env, address: string): Promise<string> {
  const at = address.lastIndexOf("@");
  let local = address.slice(0, at).split("+", 1)[0] ?? "";
  let domain = address.slice(at + 1);
  if (GMAIL.has(domain)) {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  return mac(env, `email-address\0${local}@${domain}`);
}

/** The eight padded groups of an IPv6 address, or null for anything else. */
function ipv6Groups(ip: string): string[] | null {
  const lower = ip.toLowerCase();
  if (!lower.includes(":")) return null;
  const halves = lower.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string) => (part === "" ? [] : part.split(":"));
  const head = groups(halves[0] ?? "");
  const tail = groups(halves[1] ?? "");
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [
    ...head,
    ...Array<string>(halves.length === 1 ? 0 : missing).fill("0"),
    ...tail,
  ];
  return all.every((group) => /^[0-9a-f]{1,4}$/.test(group))
    ? all.map((group) => group.padStart(4, "0"))
    : null;
}

/** The network a visitor limits as one: the full address for IPv4, the /64 for IPv6, which one subscriber can rotate through freely. */
export function networkOf(ip: string): string {
  const lower = ip.toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (mapped) return mapped[1] as string;
  const groups = ipv6Groups(lower);
  return groups ? `${groups.slice(0, 4).join(":")}::/64` : lower;
}

/** The /48 an IPv6 address is in, the largest block one site is usually given; null for IPv4. */
export function siteOf(ip: string): string | null {
  const groups = ipv6Groups(ip);
  return groups ? `${groups.slice(0, 3).join(":")}::/48` : null;
}

const ipKeyOf = (env: Env, ip: string) =>
  mac(env, `email-ip\0${networkOf(ip)}`);
const siteKeyOf = async (env: Env, ip: string) => {
  const site = siteOf(ip);
  return site && (await mac(env, `email-site\0${site}`));
};
const codeHashOf = (env: Env, id: string, code: string) =>
  mac(env, `email-code\0${id}\0${code}`);

/** Eight decimal digits, uniform: values past the last whole hundred million are drawn again. */
function newCode(): string {
  const space = 100_000_000;
  const below = Math.floor(2 ** 32 / space) * space;
  const word = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(word);
    const value = word[0] as number;
    if (value < below) return String(value % space).padStart(8, "0");
  }
}

/** Whether a request was asked for by the browser holding this nonce. */
export async function fromBrowser(
  request: EmailRequest,
  browser: string | null | undefined,
): Promise<boolean> {
  if (!request.browserKey || !browser || !NONCE.test(browser)) return false;
  return constantTimeEqual(await sha256(browser), request.browserKey);
}

interface Row {
  id: string;
  purpose: EmailPurpose;
  accountId: string | null;
  address: string | null;
  browserKey: string | null;
  native: number;
  next: string;
  expiresAt: string;
}
const requestOf = (row: Row): EmailRequest => ({
  id: row.id,
  purpose: row.purpose,
  accountId: row.accountId,
  address: row.address,
  browserKey: row.browserKey,
  native: Boolean(row.native),
  next: row.next,
  expiresAt: Date.parse(row.expiresAt),
});

const iso = (ms: number) => new Date(ms).toISOString();

// Parameters shared by both inserts: ?1 id, ?2 addressKey, ?3 address,
// ?4 ipKey, ?5 browserKey, ?6 codeHash, ?7 linkHash, ?8 native, ?9 next,
// ?10 createdAt, ?11 expiresAt, ?12-?15 the windows' starts, ?16 accountId, ?17 siteKey.
// The limits are counted in the insert itself, so two requests at once cannot both pass the last free place.
const WITHIN_LIMITS = `
  (SELECT count(*) FROM "email_requests" WHERE "addressKey" = ?2 AND "createdAt" > ?12) < ${LIMITS.addressShort.count}
  AND (SELECT count(*) FROM "email_requests" WHERE "addressKey" = ?2 AND "createdAt" > ?13) < ${LIMITS.addressDay.count}
  AND (SELECT count(*) FROM "email_requests" WHERE "ipKey" = ?4 AND "createdAt" > ?14) < ${LIMITS.ip.count}
  AND (SELECT coalesce(sum("attempts"), 0) FROM "email_requests" WHERE "ipKey" = ?4 AND "createdAt" > ?15) < ${LIMITS.ipWrongCodes.count}
  AND (SELECT count(*) FROM "email_requests" WHERE "ipKey" = ?4 AND "createdAt" > ?13) < ${LIMITS.networkDay.count}
  AND (?17 IS NULL OR (SELECT count(*) FROM "email_requests" WHERE "siteKey" = ?17 AND "createdAt" > ?13) < ${LIMITS.siteDay.count})
  AND (SELECT count(*) FROM "email_requests" WHERE "createdAt" > ?13 AND "purpose" <> 'not-linked') < ${LIMITS.serviceDay.count}
  AND (?16 IS NULL OR (SELECT count(*) FROM "email_requests" WHERE "accountId" = ?16 AND "purpose" = 'add' AND "createdAt" > ?13) < ${LIMITS.accountDay.count})`;
const INSERTED = `INSERT INTO "email_requests" ("id","purpose","addressKey","address","accountId","ipKey","browserKey","codeHash","linkHash","native","next","attempts","createdAt","expiresAt","siteKey")`;

/** Signs in only a person who verified this address and is not disabled; anyone else gets a not-linked request with an unsent code. One statement either way. */
const ASK_TO_SIGN_IN = `${INSERTED}
  SELECT ?1, CASE WHEN "u"."id" IS NULL THEN 'not-linked' ELSE 'sign-in' END, ?2,
    CASE WHEN "u"."id" IS NULL THEN ?3 END, "u"."id", ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10, ?11, ?17
  FROM (SELECT 1) LEFT JOIN "user" AS "u"
    ON "u"."email" = ?3 AND "u"."emailVerified" = 1 AND "u"."kind" = 'person' AND "u"."disabledAt" IS NULL
  WHERE ${WITHIN_LIMITS}
  RETURNING "purpose"`;
const ASK_TO_ADD = `${INSERTED}
  SELECT ?1, 'add', ?2, ?3, ?16, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10, ?11, ?17
  WHERE ${WITHIN_LIMITS}
  RETURNING "purpose"`;

const NOT_LINKED_TODAY = `SELECT count(*) AS "count" FROM "email_requests" WHERE "createdAt" > ?1 AND "purpose" = 'not-linked'`;

// The row whose ageing out of a window frees a place in it, for each limit a sign-in can meet. ?1 addressKey, ?2 ipKey, ?3 siteKey, ?4-?6 the windows' starts.
const freeing = (where: string, count: number) =>
  `(SELECT "createdAt" FROM "email_requests" WHERE ${where} ORDER BY "createdAt" DESC LIMIT 1 OFFSET ${count - 1})`;
const FREEING = `SELECT
  ${freeing(`"addressKey" = ?1 AND "createdAt" > ?4`, LIMITS.addressShort.count)} AS "addressShort",
  ${freeing(`"addressKey" = ?1 AND "createdAt" > ?6`, LIMITS.addressDay.count)} AS "addressDay",
  ${freeing(`"ipKey" = ?2 AND "createdAt" > ?5`, LIMITS.ip.count)} AS "ip",
  (SELECT "createdAt" FROM (SELECT "createdAt", sum("attempts") OVER (ORDER BY "createdAt" DESC) AS "wrong" FROM "email_requests" WHERE "ipKey" = ?2 AND "createdAt" > ?5) WHERE "wrong" >= ${LIMITS.ipWrongCodes.count} ORDER BY "createdAt" DESC LIMIT 1) AS "ipWrongCodes",
  ${freeing(`"ipKey" = ?2 AND "createdAt" > ?6`, LIMITS.networkDay.count)} AS "networkDay",
  ${freeing(`"siteKey" = ?3 AND "createdAt" > ?6`, LIMITS.siteDay.count)} AS "siteDay",
  ${freeing(`"createdAt" > ?6 AND "purpose" <> 'not-linked'`, LIMITS.serviceDay.count)} AS "serviceDay"`;

/** Seconds until a refused sign-in is taken again. */
async function waitFor(env: Env, address: string, ip: string) {
  const now = Date.now();
  const row = await env.ACCOUNTS.prepare(FREEING)
    .bind(
      await addressKey(env, address),
      await ipKeyOf(env, ip),
      await siteKeyOf(env, ip),
      iso(now - LIMITS.addressShort.ms),
      iso(now - LIMITS.ip.ms),
      iso(now - EMAIL_REQUEST_KEEP_MS),
    )
    .first<Partial<Record<keyof typeof LIMITS, string | null>>>();
  const free = Object.entries(row ?? {}).map(([limit, at]) =>
    at ? Date.parse(at) + LIMITS[limit as keyof typeof LIMITS].ms : 0,
  );
  return Math.max(0, Math.ceil((Math.max(0, ...free) - now) / 1000));
}

async function insert(
  env: Env,
  sql: string,
  input: {
    address: string;
    ip: string;
    browser: string | null;
    accountId: string | null;
    native: boolean;
    next: string;
  },
) {
  const now = Date.now();
  const id = crypto.randomUUID();
  const code = newCode();
  const token = generateRandomString(43, "a-z", "A-Z", "0-9");
  const [addressHash, ipKey, siteKey, browserKey, codeHash, linkHash] =
    await Promise.all([
      addressKey(env, input.address),
      ipKeyOf(env, input.ip),
      siteKeyOf(env, input.ip),
      input.browser === null ? null : sha256(input.browser),
      codeHashOf(env, id, code),
      sha256(token),
    ]);
  const day = iso(now - EMAIL_REQUEST_KEEP_MS);
  // Both statements run for every ask, so each address takes the same path.
  const [inserted, notLinked] = await env.ACCOUNTS.batch<
    { purpose: EmailPurpose } | { count: number }
  >([
    env.ACCOUNTS.prepare(sql).bind(
      id,
      addressHash,
      input.address,
      ipKey,
      browserKey,
      codeHash,
      linkHash,
      input.native ? 1 : 0,
      input.next,
      iso(now),
      iso(now + EMAIL_REQUEST_SECONDS * 1000),
      iso(now - LIMITS.addressShort.ms),
      day,
      iso(now - LIMITS.ip.ms),
      iso(now - LIMITS.ipWrongCodes.ms),
      input.accountId,
      siteKey,
    ),
    env.ACCOUNTS.prepare(NOT_LINKED_TODAY).bind(day),
  ]);
  const row = inserted?.results[0] as { purpose: EmailPurpose } | undefined;
  if (!row) return null;
  const today = notLinked?.results[0] as { count: number } | undefined;
  return {
    id,
    code,
    token,
    purpose: row.purpose,
    /** False once the day's mail to addresses no account uses is spent. */
    mailed:
      row.purpose !== "not-linked" ||
      (today?.count ?? 0) <= LIMITS.notLinkedDay.count,
  };
}

function normalOrThrow(address: string): string {
  const normal = normalEmail(address);
  if (!normal) throw new TypeError("Not an address that can be mailed");
  return normal;
}

/** Starts a sign-in. Decides sign-in vs not-linked itself and sends the mail in `ctx.waitUntil`; the caller cannot tell which. */
export async function askToSignIn(
  env: Env,
  ctx: ExecutionContext,
  input: {
    address: string;
    ip: string;
    browser: string;
    native: boolean;
    next: string;
    origin: string;
  },
): Promise<{ id: string } | { limited: true; wait: number }> {
  const address = normalOrThrow(input.address);
  if (!NONCE.test(input.browser)) throw new TypeError("Not a browser nonce");
  const asked = await insert(env, ASK_TO_SIGN_IN, {
    address,
    ip: input.ip,
    browser: input.browser,
    accountId: null,
    native: input.native,
    next: input.next,
  });
  if (!asked)
    return { limited: true, wait: await waitFor(env, address, input.ip) };
  const link = `${originOf(input.origin, "auth")}/auth/email?token=${asked.token}`;
  let mail: Mail;
  if (asked.purpose !== "sign-in") {
    mail = input.native
      ? { kind: "not-linked-in-app" }
      : { kind: "not-linked", link };
  } else if (input.native) {
    // A mailed link can explain where to enter the code, but only the
    // original app window can spend it. Use the destination for copy only.
    const role = ownerOf(input.next);
    mail = {
      kind: "app-sign-in",
      app: role === "player" || role === "gameday" ? role : null,
      code: asked.code,
      link,
    };
  } else {
    mail = { kind: "sign-in", code: asked.code, link };
  }
  if (asked.mailed) ctx.waitUntil(sendMail(env, address, mail));
  return { id: asked.id };
}

/** Starts adding an address to a signed-in person's account. Same answer whether or not another account has it. */
export async function askToAdd(
  env: Env,
  ctx: ExecutionContext,
  input: { address: string; ip: string; accountId: string; origin: string },
): Promise<{ id: string } | { limited: true }> {
  const address = normalOrThrow(input.address);
  const asked = await insert(env, ASK_TO_ADD, {
    address,
    ip: input.ip,
    browser: null,
    accountId: input.accountId,
    native: false,
    next: "",
  });
  if (!asked) return { limited: true };
  const link = `${originOf(input.origin, "auth")}/auth/email/add?token=${asked.token}`;
  ctx.waitUntil(
    sendMail(env, address, { kind: "add", code: asked.code, link }),
  );
  return { id: asked.id };
}

/** A browser spends only the sign-in it asked for; an account spends only the add it asked for. Bound as ?4. */
async function binding(bound: Bound): Promise<{ sql: string; value: string }> {
  if ("browser" in bound)
    return {
      sql: `"browserKey" = ?4 AND "purpose" = 'sign-in'`,
      value: await sha256(bound.browser),
    };
  return {
    sql: `"accountId" = ?4 AND "purpose" = 'add'`,
    value: bound.accountId,
  };
}

/** One conditional UPDATE: a match spends the request; a miss adds an attempt; the fifth miss spends it. */
export async function takeCode(
  env: Env,
  input: { id: string; code: string; bound: Bound },
): Promise<Taken> {
  const now = iso(Date.now());
  const [hash, bound] = await Promise.all([
    codeHashOf(env, input.id, input.code),
    binding(input.bound),
  ]);
  // One transaction. The first statement alone spends the request, so of two
  // right codes at once only one finds it unspent. A miss, from any browser
  // or account, counts against the request, so it answers "wrong" alike and a
  // not-linked request (whose code was never sent) looks the same.
  const [spent, missed] = await env.ACCOUNTS.batch<Row | { attempts: number }>([
    env.ACCOUNTS.prepare(
      `UPDATE "email_requests" SET "usedAt" = ?1
       WHERE "id" = ?2 AND "usedAt" IS NULL AND "expiresAt" > ?1 AND "codeHash" = ?3 AND ${bound.sql}
       RETURNING ${COLUMNS}`,
    ).bind(now, input.id, hash, bound.value),
    env.ACCOUNTS.prepare(
      `UPDATE "email_requests"
       SET "attempts" = "attempts" + 1,
           "usedAt" = CASE WHEN "attempts" + 1 >= ${CODE_ATTEMPTS} THEN ?1 END
       WHERE "id" = ?2 AND "usedAt" IS NULL AND "expiresAt" > ?1
       RETURNING "attempts"`,
    ).bind(now, input.id),
  ]);
  const row = spent?.results[0] as Row | undefined;
  if (row) return { request: requestOf(row) };
  return missed?.results.length ? { error: "wrong" } : { error: "expired" };
}

/** Reads a link's request without spending it (for the GET page). */
export async function peekLink(
  env: Env,
  token: string,
): Promise<EmailRequest | null> {
  if (!TOKEN.test(token)) return null;
  const row = await env.ACCOUNTS.prepare(
    `SELECT ${COLUMNS} FROM "email_requests"
     WHERE "linkHash" = ?1 AND "usedAt" IS NULL AND "expiresAt" > ?2`,
  )
    .bind(await sha256(token), iso(Date.now()))
    .first<Row>();
  return row ? requestOf(row) : null;
}

/** Reads a not-linked request by id for the browser that asked, without spending it (for the confirm page). */
export async function peekRequest(
  env: Env,
  input: { id: string; browser: string },
): Promise<EmailRequest | null> {
  const row = await env.ACCOUNTS.prepare(
    `SELECT ${COLUMNS} FROM "email_requests"
     WHERE "id" = ?1 AND "purpose" = 'not-linked' AND "browserKey" = ?2 AND "usedAt" IS NULL AND "expiresAt" > ?3`,
  )
    .bind(input.id, await sha256(input.browser), iso(Date.now()))
    .first<Row>();
  return row ? requestOf(row) : null;
}

/** Spends a link: needs the same binding as takeCode. */
export async function takeLink(
  env: Env,
  input: { token: string; bound: Bound },
): Promise<EmailRequest | null> {
  if (!TOKEN.test(input.token)) return null;
  const [hash, bound] = await Promise.all([
    sha256(input.token),
    binding(input.bound),
  ]);
  const row = await env.ACCOUNTS.prepare(
    `UPDATE "email_requests" SET "usedAt" = ?1
     WHERE "linkHash" = ?3 AND "usedAt" IS NULL AND "expiresAt" > ?1 AND ${bound.sql}
     RETURNING ${COLUMNS}`,
  )
    .bind(iso(Date.now()), null, hash, bound.value)
    .first<Row>();
  return row ? requestOf(row) : null;
}

/** Spends a not-linked request when its attach is confirmed (T5). */
export async function takeRequest(
  env: Env,
  input: { id: string; browser: string; purpose: "not-linked" },
): Promise<EmailRequest | null> {
  const row = await env.ACCOUNTS.prepare(
    `UPDATE "email_requests" SET "usedAt" = ?1
     WHERE "id" = ?2 AND "purpose" = 'not-linked' AND "browserKey" = ?3 AND "usedAt" IS NULL AND "expiresAt" > ?1
     RETURNING ${COLUMNS}`,
  )
    .bind(iso(Date.now()), input.id, await sha256(input.browser))
    .first<Row>();
  return row ? requestOf(row) : null;
}

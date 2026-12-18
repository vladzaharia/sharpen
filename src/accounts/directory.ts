import type { Env } from "../env";
import { isSnowflake } from "../protocol";
import { OAUTH_PLACEHOLDER_SUFFIX } from "./lifetimes";
import { ACCOUNT_METHODS, type MethodId } from "./methods";
import { avatarHashOf } from "./session";
import { CONFIRMED_ACCOUNT, purgeUnconfirmed } from "./unconfirmed.ts";

export const ACCOUNT_SEARCH_LIMIT = 25;
const QUERY_LIMIT = 100;

export interface MethodRow {
  id: MethodId;
  label: string;
  /** The linked account's name, or the address, shown to its owner only. */
  identity?: string;
  removable: boolean;
}
export interface AccountSummary {
  discordId: string;
  name: string;
  avatar?: string;
}
export interface PersonAccount extends AccountSummary {
  accountId: string;
  methods: MethodRow[];
  signedIn: boolean;
}
export type PublicAccount = Omit<PersonAccount, "accountId">;

interface UserRow {
  id: string;
  name: string;
  image: string | null;
  discordId: string;
}

/** Whether the account holds an email a person verified. A placeholder is never one. */
export const hasEmail = (user: {
  email: string;
  emailVerified: boolean | number;
}) =>
  Boolean(user.emailVerified) && !user.email.endsWith(OAUTH_PLACEHOLDER_SUFFIX);

/** The one place a person's sign-in methods are derived. Registry order; a provider the registry does not list is dropped. `self` shows the address; anyone else sees the label only. */
export function methodRows(
  user: { name: string; email: string; emailVerified: boolean | number },
  accounts: { providerId: string; accountId: string }[],
  viewer: "self" | "other",
): MethodRow[] {
  return ACCOUNT_METHODS.flatMap((method): MethodRow[] => {
    if (method.kind === "email")
      return hasEmail(user)
        ? [
            {
              id: method.id,
              label: method.label,
              ...(viewer === "self" ? { identity: user.email } : {}),
              removable: method.removable,
            },
          ]
        : [];
    return accounts
      .filter((account) => account.providerId === method.id)
      .map((account) => ({
        id: method.id,
        label: method.label,
        identity: method.identity(user, account),
        removable: method.removable,
      }));
  });
}

const summary = (row: UserRow): AccountSummary => {
  const avatar = avatarHashOf(row.image);
  return {
    discordId: row.discordId,
    name: row.name,
    ...(avatar ? { avatar } : {}),
  };
};

/** A person's account, or null when they never signed in, are disabled, or are not a person. */
export async function personAccount(
  env: Env,
  discordId: string,
  viewer: "self" | "other" = "other",
): Promise<PersonAccount | null> {
  if (!isSnowflake(discordId)) return null;
  const user = await env.ACCOUNTS.prepare(
    `SELECT "id","name","image","discordId","email","emailVerified" FROM "user" WHERE "discordId" = ? AND "kind" = 'person' AND "disabledAt" IS NULL`,
  )
    .bind(discordId)
    .first<UserRow & { email: string; emailVerified: number }>();
  if (!user) return null;
  await purgeUnconfirmed(env, user.id);
  const [accounts, live] = await env.ACCOUNTS.batch([
    env.ACCOUNTS.prepare(
      `SELECT "providerId","accountId" FROM "account" WHERE "userId" = ? AND ${CONFIRMED_ACCOUNT}`,
    ).bind(user.id),
    env.ACCOUNTS.prepare(
      `SELECT 1 AS live FROM "session" WHERE "userId" = ? AND "expiresAt" > ? LIMIT 1`,
    ).bind(user.id, new Date().toISOString()),
  ]);
  return {
    ...summary(user),
    accountId: user.id,
    methods: methodRows(
      user,
      (accounts?.results ?? []) as { providerId: string; accountId: string }[],
      viewer,
    ),
    signedIn: (live?.results.length ?? 0) > 0,
  };
}

const fold = (text: string) => text.normalize("NFC").toLowerCase();
const SCAN_PAGE = 500;

/** People only, by exact Discord ID or case-insensitive name prefix; newest first. The prefix is folded here because SQLite folds ASCII only. */
export async function searchAccounts(
  env: Env,
  query: string,
): Promise<AccountSummary[]> {
  const q = query.trim().slice(0, QUERY_LIMIT);
  const select = `SELECT "id","name","image","discordId" FROM "user" WHERE "kind" = 'person' AND "disabledAt" IS NULL`;
  if (isSnowflake(q) || !q) {
    const { results } = await env.ACCOUNTS.prepare(
      `${select} ${q ? `AND "discordId" = ?` : ""} ORDER BY "updatedAt" DESC, "name" LIMIT ${ACCOUNT_SEARCH_LIMIT}`,
    )
      .bind(...(q ? [q] : []))
      .all<UserRow>();
    return results.map(summary);
  }
  const prefix = fold(q);
  const found: UserRow[] = [];
  for (
    let offset = 0;
    found.length < ACCOUNT_SEARCH_LIMIT;
    offset += SCAN_PAGE
  ) {
    const { results } = await env.ACCOUNTS.prepare(
      `${select} ORDER BY "updatedAt" DESC, "name" LIMIT ${SCAN_PAGE} OFFSET ${offset}`,
    ).all<UserRow>();
    for (const row of results)
      if (
        found.length < ACCOUNT_SEARCH_LIMIT &&
        fold(row.name).startsWith(prefix)
      )
        found.push(row);
    if (results.length < SCAN_PAGE) break;
  }
  return found.map(summary);
}

/** What a page may see: no library account ID. */
export const publicAccount = ({
  accountId: _accountId,
  ...account
}: PersonAccount): PublicAccount => account;

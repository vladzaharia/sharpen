import type { Env } from "../env";
import { isSnowflake } from "../protocol";
import { type MethodId, SIGN_IN_METHODS } from "./methods";
import { avatarHashOf } from "./session";

export const ACCOUNT_SEARCH_LIMIT = 25;
const QUERY_LIMIT = 100;

export interface MethodRow {
  id: MethodId;
  label: string;
  identity: string;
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

/** The one place a person's sign-in methods are derived. Registry order; a provider the registry does not list is dropped. */
export function methodRows(
  user: { name: string },
  accounts: { providerId: string; accountId: string }[],
): MethodRow[] {
  return SIGN_IN_METHODS.flatMap((method) =>
    accounts
      .filter((account) => account.providerId === method.id)
      .map((account) => ({
        id: method.id,
        label: method.label,
        identity: method.identity(user, account),
      })),
  );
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
): Promise<PersonAccount | null> {
  if (!isSnowflake(discordId)) return null;
  const user = await env.ACCOUNTS.prepare(
    `SELECT "id","name","image","discordId" FROM "user" WHERE "discordId" = ? AND "kind" = 'person' AND "disabledAt" IS NULL`,
  )
    .bind(discordId)
    .first<UserRow>();
  if (!user) return null;
  const [accounts, live] = await env.ACCOUNTS.batch([
    env.ACCOUNTS.prepare(
      `SELECT "providerId","accountId" FROM "account" WHERE "userId" = ?`,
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

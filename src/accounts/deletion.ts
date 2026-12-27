import { appDocument } from "../app-install";
import { loginSession, secretMatches } from "../auth";
import { base64url } from "../bytes";
import { DELETE_ACCOUNT, DELETION_REQUESTS } from "../core/app-head";
import type { PlatformDeletion } from "../core/platform";
import { readAppearance } from "../core/theme";
import type { Env } from "../env";
import { authUrl, publicUrl } from "../hosts";
import { deletionReturn } from "../native-apps";
import { requirePlatformOperator } from "../platform-routes";
import { ownAccount } from "../server-brand";
import {
  deletePage,
  demoPage,
  type Person,
  RECEIPT,
  receivedPage,
  statusPage,
} from "./account-page";
import { again, date, inboxRead, link, page, post, redirect } from "./forms";
import { avatarHashOf, type SignedIn } from "./session";

// A receipt reveals only the outcome. This must still work once sign-in is gone.
async function status(request: Request, env: Env, code: string, back: string) {
  const result = /^[a-zA-Z0-9_-]{22}$/.test(code)
    ? await env.ACCOUNTS.prepare(
        "SELECT requested_at, fulfilled_at FROM account_deletions WHERE receipt = ?",
      )
        .bind(code)
        .first<{ requested_at: number; fulfilled_at: number | null }>()
    : null;
  const look = { ...readAppearance(request), home: true };
  const { origin } = new URL(request.url);
  if (!result)
    return deletePage(
      origin,
      await asking(request, env, origin),
      look,
      code.slice(0, RECEIPT),
    );
  return statusPage(
    origin,
    look,
    back,
    date(result.requested_at),
    result.fulfilled_at === null ? null : date(result.fulfilled_at),
  );
}

/** Whoever could ask for their own deletion here, or the way to sign in for it. */
async function asking(
  request: Request,
  env: Env,
  origin: string,
  session?: SignedIn | null,
): Promise<Person | { signIn: string }> {
  const known = session === undefined ? await signedIn(request, env) : session;
  return known && !known.audience
    ? { ...known, account: await ownAccount(request, known, env) }
    : { signIn: authUrl(origin, deletionReturn(request)) };
}

const signedIn = async (request: Request, env: Env) =>
  request.headers.has("Authorization")
    ? null
    : await loginSession(request, env, true);

const forgetAsks = (env: Env, discordIds: string[]) =>
  env.WORKSHOPS.getByName("member-directory").forgetAsks(discordIds);

export async function deleteAccount(
  request: Request,
  env: Env,
  origin: string,
) {
  const url = publicUrl(DELETE_ACCOUNT, origin);
  const write = request.method === "POST";
  const form = write ? await post(request, env, origin) : null;
  if (form?.size === 1 && form.has("receipt"))
    return status(request, env, form.get("receipt")?.trim() ?? "", url);
  const session = await signedIn(request, env);
  const person = session && !session.audience ? session : null;
  if (write) {
    if (
      !person ||
      form?.size !== 2 ||
      form.get("confirm") !== "delete" ||
      !(await secretMatches(form.get("csrf"), person.csrf))
    )
      return again(request, DELETE_ACCOUNT);
    // A second tap or a second device must keep the original receipt and deadline.
    await env.ACCOUNTS.prepare(
      `
      INSERT INTO account_deletions (account_id, discord_id, receipt, requested_at)
      SELECT id, discordId, ?, ? FROM "user"
      WHERE id = ? AND discordId = ? AND kind = 'person' AND disabledAt IS NULL
      ON CONFLICT(account_id) DO NOTHING`,
    )
      .bind(
        base64url(crypto.getRandomValues(new Uint8Array(16))),
        Date.now(),
        person.accountId,
        person.id,
      )
      .run();
    // Every Discord account linked to this one, from the session alone.
    const linked = await env.ACCOUNTS.prepare(
      `SELECT discordId AS id FROM "user" WHERE id = ?1
       UNION SELECT accountId FROM "account" WHERE userId = ?1 AND providerId = 'discord'`,
    )
      .bind(person.accountId)
      .all<{ id: string }>();
    await forgetAsks(
      env,
      linked.results.map((row) => row.id),
    );
    return redirect(url);
  }
  const look = { ...readAppearance(request), home: true };
  if (session?.audience === "review")
    return demoPage(
      origin,
      { ...session, account: await ownAccount(request, session, env) },
      look,
      "Demo account",
      "Your sample team and changes expire after 12 hours.",
    );
  const who = await asking(request, env, origin, person);
  if (person && !("signIn" in who)) {
    const pending = await env.ACCOUNTS.prepare(
      "SELECT requested_at, receipt FROM account_deletions WHERE account_id = ?",
    )
      .bind(person.accountId)
      .first<{ requested_at: number; receipt: string }>();
    if (pending)
      return receivedPage(
        origin,
        who,
        look,
        date(pending.requested_at),
        pending.receipt,
      );
  }
  return deletePage(origin, who, look);
}

/** The inbox's page, its read (`read`) and its write: one check for all three. */
export async function deletionRequests(
  request: Request,
  env: Env,
  url: URL,
  read: boolean,
) {
  const operator = await requirePlatformOperator(request, env);
  if (!operator) return null;
  const inbox = publicUrl(DELETION_REQUESTS, url.origin);
  if (request.method === "POST") {
    const form = await post(request, env, url.origin);
    const id = form?.get("request");
    if (
      !id ||
      !/^[1-9]\d{0,14}$/.test(id) ||
      form?.size !== 3 ||
      form.get("done") !== "yes" ||
      !(await secretMatches(form.get("csrf"), operator.csrf))
    )
      return again(request, DELETION_REQUESTS);
    const asked = await env.ACCOUNTS.prepare(
      "SELECT discord_id AS id FROM account_deletions WHERE id = ? AND discord_id IS NOT NULL",
    )
      .bind(Number(id))
      .first<{ id: string }>();
    // This only records an outcome. It cannot delete a user, session or team record.
    const updated = await env.ACCOUNTS.prepare(
      `
      UPDATE account_deletions SET account_id = NULL, discord_id = NULL, fulfilled_at = ?
      WHERE id = ? AND fulfilled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM "user" WHERE id = account_deletions.account_id)`,
    )
      .bind(Date.now(), Number(id))
      .run();
    if (!updated.meta.changes)
      return page(
        request,
        "Request changed or account still exists",
        link(inbox, "Reload requests"),
        409,
      );
    // Again once it is done: a yes may have been said while it waited.
    if (asked) await forgetAsks(env, [asked.id]);
    return redirect(inbox);
  }
  if (!read) return appDocument(env, request, "dashboard");
  return inboxRead<
    Omit<PlatformDeletion, "removed" | "avatar"> & {
      removed: number;
      image: string | null;
    }
  >(
    url,
    operator.csrf,
    "requests",
    env.ACCOUNTS.prepare(`
    SELECT d.id, d.account_id AS accountId, d.discord_id AS discordId,
      d.requested_at AS requestedAt, u.id IS NULL AS removed,
        u.name AS name, u.image AS image
    FROM account_deletions d LEFT JOIN "user" u ON u.id = d.account_id
    WHERE d.fulfilled_at IS NULL ORDER BY d.requested_at, d.id LIMIT ? OFFSET ?`),
    ({ image, ...row }) => ({
      ...row,
      avatar: avatarHashOf(image) ?? null,
      removed: Boolean(row.removed),
    }),
  );
}

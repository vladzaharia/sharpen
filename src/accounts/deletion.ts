import { loginSession, secretMatches } from "../auth";
import { base64url } from "../bytes";
import { DELETE_ACCOUNT, DELETION_REQUESTS } from "../core/app-head";
import type { Env } from "../env";
import { authUrl, publicUrl } from "../hosts";
import { deletionReturn } from "../native-apps";
import { requirePlatformOperator } from "../platform-routes";
import { escapeHtml } from "../web-routes";
import {
  accountUrl,
  again,
  csrf,
  date,
  inboxPage,
  link,
  page,
  post,
  redirect,
} from "./forms";

const timeline =
  "We process requests within 45 days, or one month where the GDPR applies.";

const lookup = `<details class="request-check">
  <summary>Check a request</summary>
  <form class="stack" method="post">
    <div class="field">
      <label for="receipt">Confirmation code</label>
      <input id="receipt" name="receipt" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="22" required>
    </div>
    <button class="button button--secondary" type="submit">Check status</button>
  </form>
</details>`;

// A receipt reveals only the outcome. This must still work once sign-in is gone.
async function status(request: Request, env: Env, code: string, back: string) {
  const result = /^[a-zA-Z0-9_-]{22}$/.test(code)
    ? await env.ACCOUNTS.prepare(
        "SELECT fulfilled_at FROM account_deletions WHERE receipt = ?",
      )
        .bind(code)
        .first<{ fulfilled_at: number | null }>()
    : null;
  const action = link(back, "Back");
  if (!result) return page(request, "Code not found", lookup + action, 404);
  return result.fulfilled_at === null
    ? page(request, "Request received", `<p>${timeline}</p>${action}`)
    : page(
        request,
        "Account deleted",
        `<p>We deleted your Sharpen account on ${date(result.fulfilled_at)}.</p><p>A server you played in may still hold records that name you. Email <a href="mailto:support@sharpen.here">support@sharpen.here</a> to have them removed.</p>${action}`,
      );
}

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
  const session = request.headers.has("Authorization")
    ? null
    : await loginSession(request, env, true);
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
    await env.ACCOUNTS.prepare(`
      INSERT INTO account_deletions (account_id, discord_id, receipt, requested_at)
      SELECT id, discordId, ?, ? FROM "user"
      WHERE id = ? AND discordId = ? AND kind = 'person' AND disabledAt IS NULL
      ON CONFLICT(account_id) DO NOTHING`)
      .bind(
        base64url(crypto.getRandomValues(new Uint8Array(16))),
        Date.now(),
        person.accountId,
        person.id,
      )
      .run();
    return redirect(url);
  }
  const account = accountUrl(origin);
  if (session?.audience === "review")
    return page(
      request,
      "Demo account",
      `<p>Your sample team and changes expire after 12 hours.</p>${link(account, "Back to account")}`,
    );
  if (person) {
    const pending = await env.ACCOUNTS.prepare(
      "SELECT requested_at, receipt FROM account_deletions WHERE account_id = ?",
    )
      .bind(person.accountId)
      .first<{ requested_at: number; receipt: string }>();
    if (pending)
      return page(
        request,
        "Request received",
        `
        <p>Requested on ${date(pending.requested_at)}. ${timeline}</p>
        <div class="field"><label for="code">Save this confirmation code</label>
          <input id="code" readonly value="${escapeHtml(pending.receipt)}">
        </div>
        <p>Return here with your code to check the result without signing in.</p>
        ${link(account, "Back to account")}${lookup}`,
      );
  }
  const action = person
    ? `<form method="post">
         ${csrf(person.csrf)}
         <label class="check-row"><input type="checkbox" name="confirm" value="delete" required>
           <span>Permanently delete the account for <strong>${escapeHtml(person.name)}</strong></span>
         </label>
         <button class="button button--danger" type="submit">Request deletion</button>
       </form>${link(account, "Cancel")}`
    : link(
        authUrl(origin, deletionReturn(request)),
        "Sign in to request deletion",
        "primary",
      );
  return page(
    request,
    "Delete account",
    `
    <p>We’ll delete your Sharpen account for Stride and Rally.</p>
    <p>A server you played in may still hold records that name you. Email <a href="mailto:support@sharpen.here">support@sharpen.here</a> to have them removed.</p>
    <p>${timeline} Anonymous equipment totals may remain. We keep technical logs for a limited time.</p>
    <p>Your Discord account, Discord messages and copies saved on your devices or calendars stay with you.</p>
    ${action}${lookup}`,
  );
}

type Pending = {
  id: number;
  account_id: string;
  discord_id: string;
  requested_at: number;
  removed: number;
};

export async function deletionRequests(request: Request, env: Env, url: URL) {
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
    // This only records an outcome. It cannot delete a user, session or team record.
    const updated = await env.ACCOUNTS.prepare(`
      UPDATE account_deletions SET account_id = NULL, discord_id = NULL, fulfilled_at = ?
      WHERE id = ? AND fulfilled_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM "user" WHERE id = account_deletions.account_id)`)
      .bind(Date.now(), Number(id))
      .run();
    if (!updated.meta.changes)
      return page(
        request,
        "Request changed or account still exists",
        link(inbox, "Reload requests"),
        409,
      );
    return redirect(inbox);
  }
  return inboxPage<Pending>(request, url, inbox, {
    title: "Deletion requests",
    empty: "No pending requests.",
    items: env.ACCOUNTS.prepare(`
    SELECT d.id, d.account_id, d.discord_id, d.requested_at, u.id IS NULL AS removed
    FROM account_deletions d LEFT JOIN "user" u ON u.id = d.account_id
    WHERE d.fulfilled_at IS NULL ORDER BY d.requested_at, d.id LIMIT ? OFFSET ?`),
    render: (row) => `<li class="stack">
      <strong>${date(row.requested_at)}</strong>
      <span>Account ID ${escapeHtml(row.account_id)}</span>
      <span>Discord ID ${escapeHtml(row.discord_id)}</span>
      ${
        row.removed
          ? `<form method="post" class="stack" action="${escapeHtml(inbox)}">
        ${csrf(operator.csrf)}
        <input type="hidden" name="request" value="${row.id}">
        <label class="check-row"><input type="checkbox" name="done" value="yes" required>
          I removed the account
        </label>
        <button class="button button--secondary" type="submit">Mark fulfilled</button>
      </form>`
          : "<span>Account still exists</span>"
      }
    </li>`,
  });
}

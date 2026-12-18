import { loginSession, secretMatches, validOrigin } from "../auth";
import { base64url } from "../bytes";
import {
  DELETE_ACCOUNT,
  DELETION_REQUESTS,
  PINNED_ACCOUNT,
} from "../core/app-head";
import { readTheme } from "../core/theme";
import type { Env } from "../env";
import { authUrl, hostMode, internalPath, publicUrl } from "../hosts";
import { deletionReturn } from "../native-apps";
import { requirePlatformOperator } from "../platform-routes";
import { bodyText } from "../request-body";
import { escapeHtml, shell } from "../web-routes";
import { DEFAULT_TIMEZONE } from "../zones";

const timeline =
  "We process requests within 45 days, or one month where the GDPR applies.";
const date = (ms: number) =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: DEFAULT_TIMEZONE,
  }).format(ms);
const csrf = (token: string) =>
  `<input type="hidden" name="csrf" value="${escapeHtml(token)}">`;
const link = (url: string, label: string, variant = "quiet") =>
  `<a class="button button--${variant}" href="${escapeHtml(url)}">${label}</a>`;

function page(request: Request, title: string, actions: string, status = 200) {
  return shell({
    title,
    actions,
    status,
    customize: false,
    origin: new URL(request.url).origin,
    theme: readTheme(request.headers.get("Cookie")),
  });
}

const again = (request: Request, route: string) =>
  page(
    request,
    "Check your sign-in",
    link(publicUrl(route, new URL(request.url).origin), "Try again", "primary"),
    403,
  );
const redirect = (to: string) =>
  new Response(null, { status: 303, headers: { Location: to } });

async function post(request: Request, env: Env, origin: string) {
  if (
    !validOrigin(request, env) ||
    request.headers.get("Origin") !== origin ||
    request.headers.get("Content-Type")?.split(";")[0]?.trim() !==
      "application/x-www-form-urlencoded"
  )
    return null;
  const text = await bodyText(request, 512).catch(() => null);
  return text ? new URLSearchParams(text) : null;
}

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
        "Deletion complete",
        `<p>We confirmed deletion of your Sharpen account and associated data on ${date(result.fulfilled_at)}.</p>${action}`,
      );
}

async function personal(request: Request, env: Env, origin: string) {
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
  const account = publicUrl(
    hostMode(new URL(origin).hostname) === "single"
      ? PINNED_ACCOUNT
      : "/signin",
    origin,
  );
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
    <p>We’ll delete your Sharpen account for Stride and Rally, including profiles, game answers, attendance, notes and sharpening records across all servers.</p>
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
const pageSize = 12;

async function operators(request: Request, env: Env, url: URL) {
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
  const number = url.searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,5}$/.test(number))
    return new Response(null, { status: 400 });
  const current = Number(number);
  const { results } = await env.ACCOUNTS.prepare(`
    SELECT d.id, d.account_id, d.discord_id, d.requested_at, u.id IS NULL AS removed
    FROM account_deletions d LEFT JOIN "user" u ON u.id = d.account_id
    WHERE d.fulfilled_at IS NULL ORDER BY d.requested_at, d.id LIMIT ? OFFSET ?`)
    .bind(pageSize + 1, pageSize * (current - 1))
    .all<Pending>();
  const rows = results
    .slice(0, pageSize)
    .map(
      (row) => `<li class="stack">
      <strong>${date(row.requested_at)}</strong>
      <span>Account ID ${escapeHtml(row.account_id)}</span>
      <span>Discord ID ${escapeHtml(row.discord_id)}</span>
      ${
        row.removed
          ? `<form method="post" class="stack" action="${escapeHtml(inbox)}">
        ${csrf(operator.csrf)}
        <input type="hidden" name="request" value="${row.id}">
        <label class="check-row"><input type="checkbox" name="done" value="yes" required>
          I removed the account and its associated data
        </label>
        <button class="button button--secondary" type="submit">Mark fulfilled</button>
      </form>`
          : "<span>Account still exists</span>"
      }
    </li>`,
    )
    .join("");
  return page(
    request,
    "Deletion requests",
    `
    ${rows ? `<ul class="deletion-requests">${rows}</ul>` : "<p>No pending requests.</p>"}
    ${current > 1 ? link(`${inbox}?page=${current - 1}`, "Previous", "secondary") : ""}
    ${results.length > pageSize ? link(`${inbox}?page=${current + 1}`, "Next", "secondary") : ""}
    ${link(publicUrl("/platform", url.origin), "Back to servers")}`,
  );
}

export async function deletionRoute(request: Request, env: Env, url: URL) {
  if (request.method !== "GET" && request.method !== "POST") return null;
  const path = internalPath(url);
  if (
    path === DELETION_REQUESTS &&
    new URL(publicUrl(path, url.origin), url).origin === url.origin
  )
    return operators(request, env, url);
  if (
    path + url.search === DELETE_ACCOUNT &&
    new URL(publicUrl(DELETE_ACCOUNT, url.origin), url).origin === url.origin
  )
    return personal(request, env, url.origin);
  return null;
}

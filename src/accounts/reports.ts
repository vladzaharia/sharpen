import { loginSession, secretMatches } from "../auth";
import { base64url } from "../bytes";
import { REPORT_ABUSE, USER_REPORTS } from "../core/app-head";
import { readAppearance } from "../core/theme";
import type { Env } from "../env";
import { publicUrl } from "../hosts";
import { requirePlatformOperator } from "../platform-routes";
import { ownAccount } from "../server-brand";
import { escapeHtml } from "../web-routes";
import { DEFAULT_TIMEZONE } from "../zones";
import {
  demoPage,
  type PastReport,
  reportLimitPage,
  reportPage,
  reportSentPage,
  reportSignInPage,
} from "./account-page";
import {
  again,
  csrf,
  date,
  inboxPage,
  link,
  page,
  post,
  redirect,
} from "./forms";
import type { SignedIn } from "./session";

const token = () => base64url(crypto.getRandomValues(new Uint8Array(16)));
const tokenPattern = /^[a-zA-Z0-9_-]{22}$/;
const lineLimit = 120;
const detailLimit = 1200;
const hourlyLimit = 5;

type Receipt = {
  id: string;
  kind: "user" | "content";
  submitted_at: number;
  resolved_at: number | null;
};
const kindLabel = (kind: Receipt["kind"]) =>
  kind === "user" ? "User" : "Team content";
const part = (ms: number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", {
    ...options,
    timeZone: DEFAULT_TIMEZONE,
  }).format(ms);

const year = (ms: number) => part(ms, { year: "numeric" });

async function history(env: Env, accountId: string): Promise<PastReport[]> {
  const { results } = await env.ACCOUNTS.prepare(`
    SELECT id, kind, submitted_at, resolved_at FROM content_reports
    WHERE reporter_id = ? ORDER BY submitted_at DESC, rowid DESC LIMIT 5`)
    .bind(accountId)
    .all<Receipt>();
  return results.map((row) => ({
    id: row.id,
    kind: kindLabel(row.kind),
    day: part(row.submitted_at, { day: "numeric" }),
    month: part(row.submitted_at, {
      month: "short",
      ...(year(row.submitted_at) !== year(Date.now()) && { year: "numeric" }),
    }),
    date: new Date(row.submitted_at).toISOString(),
    reviewed: row.resolved_at !== null,
  }));
}

function field(form: URLSearchParams, name: string, multiline = false) {
  const raw = form.get(name)?.replaceAll("\r\n", "\n") ?? "";
  const value = raw.trim();
  if (
    !/[^\p{C}\p{Z}]/u.test(value) ||
    raw.length > (multiline ? detailLimit : lineLimit) ||
    /[\p{Cc}\p{Bidi_Control}]/u.test(multiline ? raw.replaceAll("\n", "") : raw)
  )
    return null;
  return value;
}

async function submit(
  request: Request,
  env: Env,
  session: SignedIn,
  origin: string,
) {
  const form = await post(request, env, origin, 16384);
  const nonce = form?.get("nonce");
  if (
    form?.size !== 6 ||
    !nonce ||
    !tokenPattern.test(nonce) ||
    !(await secretMatches(form.get("csrf"), session.csrf))
  )
    return again(request, REPORT_ABUSE);

  const look = readAppearance(request);
  const person = async () => ({
    ...session,
    account: await ownAccount(request, session, env),
  });
  const kind = form.get("kind");
  const subject = field(form, "subject");
  const context = field(form, "context");
  const details = field(form, "details", true);
  if (
    (kind !== "user" && kind !== "content") ||
    !subject ||
    !context ||
    !details
  )
    return reportPage(origin, await person(), look, {
      nonce,
      demo: session.audience === "review",
      refused: {
        written: {
          kind: kind ?? "",
          subject: form.get("subject") ?? "",
          context: form.get("context") ?? "",
          details: form.get("details") ?? "",
        },
        wrong: Object.entries({ subject, context, details }).flatMap(
          ([name, value]) => (value ? [] : [name]),
        ),
      },
    });

  if (session.audience === "review")
    return demoPage(
      origin,
      await person(),
      look,
      "Demo report",
      "No report was sent.",
    );

  // A refresh or double tap returns the same receipt. A genuine edit after
  // navigating back is a new report. The receipt is never a lookup credential.
  const submission = base64url(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(
          JSON.stringify([nonce, kind, subject, context, details]),
        ),
      ),
    ),
  );
  const now = Date.now();
  // Count even closed reports. The insert and quota check are a single write,
  // shared by every device and session of this person.
  const [, result] = await env.ACCOUNTS.batch<{ id: string }>([
    env.ACCOUNTS.prepare(`
      INSERT INTO content_reports (id, reporter_id, submission, kind, subject, context, details, submitted_at)
      SELECT ?, id, ?, ?, ?, ?, ?, ? FROM "user"
      WHERE id = ? AND discordId = ? AND kind = 'person' AND disabledAt IS NULL
      AND (SELECT COUNT(*) FROM content_reports WHERE reporter_id = ? AND submitted_at > ?) < ?
      ON CONFLICT (reporter_id, submission) DO NOTHING`).bind(
      token(),
      submission,
      kind,
      subject,
      context,
      details,
      now,
      session.accountId,
      session.id,
      session.accountId,
      now - 3600000,
      hourlyLimit,
    ),
    env.ACCOUNTS.prepare(
      "SELECT id FROM content_reports WHERE reporter_id = ? AND submission = ?",
    ).bind(session.accountId, submission),
  ]);
  const id = result?.results[0]?.id;
  return typeof id === "string"
    ? reportSentPage(origin, await person(), look, id)
    : reportLimitPage(origin, await person(), look);
}

export async function reportAbuse(request: Request, env: Env, origin: string) {
  const look = readAppearance(request);
  const session = request.headers.has("Authorization")
    ? null
    : await loginSession(request, env, true);
  if (!session || session.audience === "activity")
    return reportSignInPage(origin, look);
  if (request.method === "POST") return submit(request, env, session, origin);
  const demo = session.audience === "review";
  return reportPage(
    origin,
    { ...session, account: await ownAccount(request, session, env) },
    look,
    {
      nonce: token(),
      demo,
      past: demo ? [] : await history(env, session.accountId),
    },
  );
}

type Pending = Omit<Receipt, "resolved_at"> & {
  subject: string;
  context: string;
  details: string;
  discordId: string;
};

export async function userReports(request: Request, env: Env, url: URL) {
  if (request.headers.has("Authorization")) return null;
  const operator = await requirePlatformOperator(request, env);
  if (!operator) return null;
  const inbox = publicUrl(USER_REPORTS, url.origin);
  if (request.method === "POST") {
    const form = await post(request, env, url.origin);
    const id = form?.get("report");
    const outcome = form?.get("outcome");
    if (
      form?.size !== 3 ||
      !id ||
      !tokenPattern.test(id) ||
      (outcome !== "action" &&
        outcome !== "no-violation" &&
        outcome !== "duplicate") ||
      !(await secretMatches(form.get("csrf"), operator.csrf))
    )
      return again(request, USER_REPORTS);
    const updated = await env.ACCOUNTS.prepare(`
      UPDATE content_reports SET resolved_at = ?, resolved_by = ?, outcome = ?,
        subject = NULL, context = NULL, details = NULL WHERE id = ? AND resolved_at IS NULL`)
      .bind(Date.now(), operator.accountId, outcome, id)
      .run();
    if (!updated.meta.changes)
      return page(
        request,
        "Report already closed",
        link(inbox, "Reload reports"),
        409,
      );
    return redirect(inbox);
  }
  return inboxPage<Pending>(request, url, inbox, {
    title: "Reports",
    empty: "No open reports.",
    items: env.ACCOUNTS.prepare(`
    SELECT r.id, r.kind, r.subject, r.context, r.details, r.submitted_at, u.discordId
    FROM content_reports r JOIN "user" u ON u.id = r.reporter_id
    WHERE r.resolved_at IS NULL ORDER BY r.submitted_at, r.id LIMIT ? OFFSET ?`),
    render: (row) => `<li class="stack">
    <strong>${kindLabel(row.kind)} · <bdi>${escapeHtml(row.subject)}</bdi></strong>
    <span class="muted"><bdi>${escapeHtml(row.context)}</bdi> · ${date(row.submitted_at)}</span>
    <p dir="auto">${escapeHtml(row.details)}</p>
    <span>Reporter’s Discord ID <code>${escapeHtml(row.discordId)}</code></span>
    <span class="muted">Report <code>${escapeHtml(row.id)}</code></span>
    <form method="post" action="${escapeHtml(inbox)}" class="stack">
      ${csrf(operator.csrf)}
      <input type="hidden" name="report" value="${escapeHtml(row.id)}">
      <div class="field">
        <label for="outcome-${escapeHtml(row.id)}">Review outcome</label>
        <select id="outcome-${escapeHtml(row.id)}" name="outcome" required>
          <option value="" disabled selected>Choose an outcome</option>
          <option value="action">Action taken</option>
          <option value="no-violation">No violation</option>
          <option value="duplicate">Duplicate</option>
        </select>
      </div>
      <button type="submit" class="button button--secondary">Resolve report</button>
    </form>
  </li>`,
  });
}

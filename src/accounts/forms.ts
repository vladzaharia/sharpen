import { validOrigin } from "../auth";
import { PINNED_ACCOUNT } from "../core/app-head";
import { readTheme } from "../core/theme";
import type { Env } from "../env";
import { hostMode, publicUrl } from "../hosts";
import { bodyText } from "../request-body";
import { escapeHtml, shell } from "../web-routes";
import { DEFAULT_TIMEZONE } from "../zones";

export const accountUrl = (origin: string) =>
  publicUrl(
    hostMode(new URL(origin).hostname) === "single"
      ? PINNED_ACCOUNT
      : "/signin",
    origin,
  );

export const date = (ms: number) =>
  new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: DEFAULT_TIMEZONE,
  }).format(ms);
export const csrf = (token: string) =>
  `<input type="hidden" name="csrf" value="${escapeHtml(token)}">`;
export const link = (url: string, label: string, variant = "quiet") =>
  `<a class="button button--${variant}" href="${escapeHtml(url)}">${label}</a>`;

export function page(
  request: Request,
  title: string,
  actions: string,
  status = 200,
) {
  return shell({
    title,
    actions,
    status,
    customize: false,
    origin: new URL(request.url).origin,
    theme: readTheme(request.headers.get("Cookie")),
  });
}

export const again = (request: Request, route: string) =>
  page(
    request,
    "Check your sign-in",
    link(publicUrl(route, new URL(request.url).origin), "Try again", "primary"),
    403,
  );
export const redirect = (to: string) =>
  new Response(null, { status: 303, headers: { Location: to } });

export async function post(
  request: Request,
  env: Env,
  origin: string,
  limit = 512,
) {
  if (
    !validOrigin(request, env) ||
    request.headers.get("Origin") !== origin ||
    request.headers.get("Content-Type")?.split(";")[0]?.trim() !==
      "application/x-www-form-urlencoded"
  )
    return null;
  const text = await bodyText(request, limit).catch(() => null);
  return text ? new URLSearchParams(text) : null;
}

/** Both private inboxes page through open requests, oldest first. */
export async function inboxPage<Row>(
  request: Request,
  url: URL,
  inbox: string,
  options: {
    title: string;
    empty: string;
    items: D1PreparedStatement;
    render: (row: Row) => string;
  },
) {
  const number = url.searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,5}$/.test(number))
    return new Response(null, { status: 400 });
  const current = Number(number);
  const pageSize = 12;
  const { results } = await options.items
    .bind(pageSize + 1, pageSize * (current - 1))
    .all<Row>();
  const rows = results.slice(0, pageSize).map(options.render).join("");
  return page(
    request,
    options.title,
    `
    ${rows ? `<ul class="account-requests">${rows}</ul>` : `<p>${options.empty}</p>`}
    ${current > 1 ? link(`${inbox}?page=${current - 1}`, "Previous", "secondary") : ""}
    ${results.length > pageSize ? link(`${inbox}?page=${current + 1}`, "Next", "secondary") : ""}
    ${link(publicUrl("/platform", url.origin), "Back to servers")}`,
  );
}

import { validOrigin } from "../auth";
import { dayLabel } from "../core/game-clock";
import { readAppearance } from "../core/theme";
import type { Env } from "../env";
import { publicUrl } from "../hosts";
import { bodyText } from "../request-body";
import { escapeHtml, shell } from "../web-routes";
import { DEFAULT_TIMEZONE } from "../zones";
import { type Emblem, sign } from "./art";
import { breakLines } from "./pages";

/** A day on a page about deleting an account, always with its year: read against 1970. */
export const date = (ms: number) => dayLabel(ms / 1000, 0, DEFAULT_TIMEZONE);
export const link = (url: string, label: string, variant = "quiet") =>
  `<a class="button button--${variant}" href="${escapeHtml(url)}">${label}</a>`;

export function page(
  request: Request,
  title: string,
  actions: string,
  status = 200,
  emblem: Emblem = { app: "auth" },
) {
  return shell({
    title,
    stage: { step: "say", lines: breakLines(title), emblem },
    actions,
    status,
    customize: false,
    origin: new URL(request.url).origin,
    ...readAppearance(request),
  });
}

export const again = (request: Request, route: string) =>
  page(
    request,
    "Check your sign-in",
    link(
      publicUrl(route, new URL(request.url).origin),
      `${sign("refresh-cw", "")}Sign in again`,
      "primary",
    ),
    403,
    { sign: "key-round" },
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

/** Both private inboxes are read a page at a time, oldest first. */
export async function inboxRead<Row>(
  url: URL,
  token: string,
  name: "reports" | "requests",
  items: D1PreparedStatement,
  shape: (row: Row) => unknown = (row) => row,
) {
  const number = url.searchParams.get("page") ?? "1";
  if (!/^[1-9]\d{0,5}$/.test(number))
    return new Response(null, { status: 400 });
  const pageSize = 12;
  const { results } = await items
    .bind(pageSize + 1, pageSize * (Number(number) - 1))
    .all<Row>();
  return Response.json(
    {
      csrf: token,
      [name]: results.slice(0, pageSize).map(shape),
      more: results.length > pageSize,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

import {
  DELETE_ACCOUNT,
  DELETION_REQUESTS,
  REPORT_ABUSE,
  USER_REPORTS,
} from "../core/app-head";
import type { Env } from "../env";
import { internalPath, publicUrl } from "../hosts";
import { deleteAccount, deletionRequests } from "./deletion";
import { reportAbuse, userReports } from "./reports";

/** The reads behind the two inbox pages. */
const READS = new Map<string, string>([
  ["/api/platform/reports", USER_REPORTS],
  ["/api/platform/deletions", DELETION_REQUESTS],
]);

/** Installed apps accept these forms on Auth. Only platform operators can open the inboxes. */
export async function accountRequestRoute(
  request: Request,
  env: Env,
  url: URL,
) {
  if (request.method !== "GET" && request.method !== "POST") return null;
  const path = internalPath(url);
  const read = request.method === "GET" ? READS.get(path) : undefined;
  const route = read ?? (path === "/signin" ? path + url.search : path);
  if (
    route !== DELETE_ACCOUNT &&
    route !== REPORT_ABUSE &&
    route !== DELETION_REQUESTS &&
    route !== USER_REPORTS
  )
    return null;
  if (new URL(publicUrl(route, url.origin), url).origin !== url.origin)
    return null;
  switch (route) {
    case DELETE_ACCOUNT:
      return deleteAccount(request, env, url.origin);
    case REPORT_ABUSE:
      return reportAbuse(request, env, url.origin);
    case DELETION_REQUESTS:
      return deletionRequests(request, env, url, !!read);
    case USER_REPORTS:
      return userReports(request, env, url, !!read);
  }
}

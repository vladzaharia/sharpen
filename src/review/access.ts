import type { SignedIn } from "../auth";
import { hex } from "../bytes";
import { entryApp } from "../core/sweater";
import type { Env } from "../env";
import { REVIEW_GUILD, REVIEW_USER } from "./club";

const encoder = new TextEncoder();
export const REVIEW_PREFIX = "review.";
export const SESSION_SECONDS = 12 * 60 * 60;

// A separate signing key makes disabling or rotating the credential invalidate
// every demo. Neither a Discord cookie nor an Activity token can enter this realm.
export function reviewKey(env: Env) {
  return env.SESSION_SECRET?.length >= 32 &&
    /^[0-9a-f]{64}$/.test(env.APP_REVIEW_DIGEST ?? "")
    ? `${env.SESSION_SECRET}\0app-review\0${env.APP_REVIEW_DIGEST}`
    : null;
}

/** Only retain the app. Never bring a real server, game, or invitation into a demo. */
export function reviewDestination(env: Env, checked: string | null) {
  if (!checked || !reviewKey(env)) return null;
  const app = entryApp(checked);
  return app === "player" || app === "gameday" ? `/apps/${app}` : null;
}

export async function reviewCredentials(env: Env, form: URLSearchParams) {
  const name = form.get("username")?.trim().toLowerCase();
  const password = form.get("password");
  if (
    !reviewKey(env) ||
    !name ||
    name.includes("\0") ||
    !password ||
    password.length < 24
  )
    return false;
  // One high-entropy, randomly generated credential. Keep only its verifier on the Worker.
  const digest = hex(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        encoder.encode(`${name}\0${password}`),
      ),
    ),
  );
  return crypto.subtle.timingSafeEqual(
    encoder.encode(digest),
    encoder.encode(env.APP_REVIEW_DIGEST),
  );
}

// Only opt in routes whose reads and writes stay inside the isolated Workshop.
const reviewRoutes = new Set([
  "/api/apps",
  "/api/profile-servers",
  "/api/servers",
  "/api/session",
  "/api/logout",
  "/api/profile",
  "/api/tours",
  "/api/announcements/dismiss",
  "/api/player",
  "/api/player/action",
  "/api/player/games",
  "/api/player/ice",
  "/api/player/me",
  "/api/player/rules",
  "/api/player/schedule",
  "/api/player/sharpening",
  "/api/gameday/action",
  "/api/gameday/calendar",
  "/api/gameday/discipline",
  "/api/gameday/game",
  "/api/gameday/home",
  "/api/gameday/players",
  "/api/gameday/rules",
  "/api/gameday/today",
  "/api/gameday/bench/action",
  "/api/gameday/bench/duties",
  "/api/gameday/bench/events",
  "/api/gameday/bench/people",
  "/api/gameday/bench/phone",
  "/api/gameday/bench/reliability",
  "/api/gameday/bench/subs",
  "/api/gameday/bench/waitlist",
]);

export function reviewRequest(request: Request) {
  const { pathname } = new URL(request.url);
  if (request.headers.has("Authorization")) return false;
  if (pathname.startsWith("/auth/"))
    return pathname === "/auth/logout" || pathname === "/auth/continue";
  if (!pathname.startsWith("/api/")) return true;
  return (
    reviewRoutes.has(pathname) ||
    /^\/api\/player\/(games|players)\/[^/]+$/.test(pathname)
  );
}

/** The hash of the issued cookie selects a fresh, private team. No user-supplied object names. */
export function sessionWorkshop(env: Env, session: SignedIn, guildId: string) {
  if (session.audience === "review") {
    if (session.id !== REVIEW_USER || guildId !== REVIEW_GUILD)
      throw new Error("Invalid demo selection");
    return env.REVIEW_WORKSHOPS.getByName(session.key);
  }
  if (guildId === REVIEW_GUILD || session.id === REVIEW_USER)
    throw new Error("Reserved identity");
  return env.WORKSHOPS.getByName(guildId);
}

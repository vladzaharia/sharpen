import type { SignedIn } from "../auth";
import { isReviewGuild } from "../core/review-scope";
import { entryApp } from "../core/sweater";
import type { Env } from "../env";
import { REVIEW_USER, reviewActor } from "./club";

/** Only retain the app. Never bring a real server, game, or invitation into a demo. */
export function reviewDestination(checked: string | null) {
  if (!checked) return null;
  const app = entryApp(checked);
  return app === "player" || app === "gameday" ? `/apps/${app}` : null;
}

// Only opt in routes whose reads and writes stay inside the isolated Workshop.
const reviewRoutes = new Set([
  "/api/account/methods",
  "/api/apps",
  "/api/profile-servers",
  "/api/servers",
  "/api/session",
  "/api/logout",
  "/api/profile",
  "/api/tours",
  "/api/announcements/dismiss",
  "/api/people/blocks",
  "/api/player",
  "/api/player/action",
  "/api/player/hone",
  "/api/gameday/hone",
  "/api/player/games",
  "/api/player/ice",
  "/api/player/device",
  "/api/gameday/device",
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
  "/api/gameday/bench/goals",
  "/api/gameday/bench/league",
  "/api/gameday/bench/lineup-channel",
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
    return (
      pathname === "/auth/logout" ||
      pathname === "/auth/continue" ||
      pathname === "/auth/finish"
    );
  if (!pathname.startsWith("/api/")) return true;
  return (
    reviewRoutes.has(pathname) ||
    /^\/api\/player\/(games|players)\/[^/]+$/.test(pathname)
  );
}

// Rally's offline queues use the server ID. A new login on the same device
// must not inherit unsent edits, even though the reviewer plays the same person.
// Keep the display ID outside Discord's unsigned 64-bit range. Only the
// server-side session key below can name the corresponding SQLite object.
export function reviewGuildId(id: DurableObjectId) {
  const bits = BigInt(`0x${id.toString().slice(0, 16)}`);
  return String(90_000_000_000_000_000_000n + BigInt.asUintN(63, bits));
}

export { isReviewGuild };

export function reviewServer(
  env: Env,
  session: Pick<SignedIn, "audience" | "id"> & { key?: string },
) {
  if (
    session.audience !== "review" ||
    session.id !== REVIEW_USER ||
    !session.key
  )
    return null;
  return {
    ...reviewActor.server,
    id: reviewGuildId(env.REVIEW_WORKSHOPS.idFromName(session.key)),
  };
}

/** The hash of the issued cookie selects a fresh, private team. No user-supplied object names. */
export function sessionWorkshop(env: Env, session: SignedIn, guildId: string) {
  if (session.audience === "review") {
    if (reviewServer(env, session)?.id !== guildId)
      throw new Error("Invalid demo selection");
    return env.REVIEW_WORKSHOPS.getByName(session.key);
  }
  if (isReviewGuild(guildId) || session.id === REVIEW_USER)
    throw new Error("Reserved identity");
  return env.WORKSHOPS.getByName(guildId);
}

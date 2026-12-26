import { base64url } from "../bytes";
import { rinkGuideFor } from "../core/rink-guides";
import { movedRink, placeWords } from "../core/rink-words";
import type { Env } from "../env";
import type { Actor } from "../settings";
import { sha256Hex } from "../sha256";
import type { ActivityGame } from "./agenda";
import { activityConfigured, sendActivity } from "./apns";
import { type DeviceApp, deviceKey, TEAM_WRAP_MS } from "./model";

const prefix = "game-activity:";
const encoder = new TextEncoder();
const maximumReturn = 11 * 3600;
const bound = 36 * 3600;
const clock = () => Math.floor(Date.now() / 1000);

export type ActivityCommand = { activity: string } & (
  | { action: "stop" }
  | {
      action: "follow";
      plan: string;
      start: number;
      end: number;
      until: number;
      venue: string;
      token: string;
      teamView?: true;
    }
);

/** The phone supplies a short-lived delivery address and a cutoff. Only the
 * club can supply game data. Reject arbitrary payloads, links and recipients. */
export function activityCommand(
  action: string,
  body: Record<string, unknown>,
): ActivityCommand | null {
  const { activity, plan, start, end, until, venue, token, teamView } = body;
  if (typeof activity !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(activity))
    return null;
  if (action === "stop") return { action, activity };
  if (
    action !== "follow" ||
    typeof plan !== "string" ||
    !/^game-[\w-]{1,95}$/.test(plan) ||
    typeof start !== "number" ||
    typeof end !== "number" ||
    typeof until !== "number" ||
    ![start, end, until].every(Number.isSafeInteger) ||
    start >= end ||
    until <= start ||
    (teamView !== undefined && teamView !== true) ||
    until > end + (teamView ? TEAM_WRAP_MS / 1000 : maximumReturn) ||
    end - start > 7 * 86400 ||
    typeof venue !== "string" ||
    !/^[a-f0-9]{64}$/.test(venue) ||
    typeof token !== "string" ||
    !/^(?:[0-9a-f]{2}){16,256}$/.test(token)
  )
    return null;
  return {
    action,
    activity,
    plan,
    start,
    end,
    until,
    venue,
    token,
    ...(teamView === true && { teamView }),
  };
}

type Registration = {
  app: DeviceApp;
  member: string;
  session: string;
  game: string;
  credential: string;
  address: string;
  version: string;
  venue: string;
  /** The rink at the start, from our own list. */
  from?: string;
  next: number;
  verify: number;
  expires: number;
  deadline: number;
  originalEnd: number;
  until: number;
  sent: string;
  revision: string;
  rollAt?: number;
  teamView?: true;
};
type Reader = (
  actor: Actor,
  app: DeviceApp,
  game: string,
) => ActivityGame | null;
type Authorize = (member: string, session: string) => Promise<Actor | null>;

function watches(storage: DurableObjectStorage) {
  return storage.kv.list<Registration>({ prefix });
}
export function nextActivity(storage: DurableObjectStorage) {
  const next = storage.kv.get<number>("next-game-activity");
  return next === undefined ? null : next * 1000;
}

function save(
  storage: DurableObjectStorage,
  key: string,
  value: Registration | null,
) {
  storage.transactionSync(() => {
    if (value) storage.kv.put(key, value);
    else storage.kv.delete(key);
    const wake = Math.min(
      ...Array.from(watches(storage), ([, item]) => item.next),
    );
    if (Number.isFinite(wake)) storage.kv.put("next-game-activity", wake);
    else storage.kv.delete("next-game-activity");
  });
}

// Sealing a new address is the only asynchronous part of registration.
// Stops and rotations can arrive while Web Crypto is running, even before
// there is a stored record to invalidate. Never persist a superseded result.
type Pending = { request: string; address: Promise<string> };
const pending = new WeakMap<DurableObjectStorage, Map<string, Pending>>();

export function clearActivities(storage: DurableObjectStorage) {
  pending.get(storage)?.clear();
  if (nextActivity(storage) === null) return;
  storage.transactionSync(() => {
    for (const [key] of Array.from(watches(storage))) storage.kv.delete(key);
    storage.kv.delete("next-game-activity");
  });
}

// Bind each encrypted address to just one subscription. No cookies or
// reusable sign-in credentials are stored with it.
async function addressKey(secret: string) {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode("sharpen"),
      info: encoder.encode("activity-address-v1"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
function bytes(text: string) {
  return Uint8Array.from(
    atob(text.replaceAll("-", "+").replaceAll("_", "/")),
    (x) => x.charCodeAt(0),
  );
}
async function protect(secret: string, key: string, token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(key) },
    await addressKey(secret),
    encoder.encode(token),
  );
  return `${base64url(iv)}.${base64url(new Uint8Array(result))}`;
}
async function openAddress(secret: string, key: string, sealed: string) {
  const [nonce, cipher] = sealed.split(".");
  if (!nonce || !cipher) return null;
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes(nonce),
        additionalData: encoder.encode(key),
      },
      await addressKey(secret),
      bytes(cipher),
    ),
  );
}

// No app route, person's name, address, membership or team ID in the push. A
// new rink is named only when Sharpen knows it, from its own list. A player's
// facts carry the other team's name, their jersey color and numbered
// locker room, whether the beer is on them and the result.
export function activityChange(
  game: ActivityGame,
  venue: string,
  from?: string,
) {
  const { start, end, zone, practice, final, dressMinutes, roll, teamTask } =
    game;
  const rinkChanged = sha256Hex(encoder.encode(game.place)) !== venue;
  const rink = rinkChanged ? movedRink(game.place, from) : undefined;
  const facts = rink ? { ...game.facts, rink } : game.facts;
  // An older app ignores `facts`. A player's are the whole truth when here.
  return {
    start,
    end,
    zone,
    practice,
    final,
    rinkChanged,
    ...(dressMinutes !== undefined && { dressMinutes }),
    ...(roll?.active && !final && !teamTask && { roll }),
    ...(teamTask && { teamTask }),
    ...(!final && game.hasLineup && { hasLineup: true }),
    ...(facts && { facts }),
  };
}
function deadline(
  item: Pick<Registration, "expires" | "until" | "originalEnd" | "teamView">,
  game: ActivityGame,
  changed: boolean,
) {
  // A captain can finish the team's work after a rink move or with no drive.
  if (item.teamView) {
    if (game.teamTask === "complete") return 0;
    return Math.min(item.expires, game.end + item.until - item.originalEnd);
  }
  // An early final without a usable return estimate has no remaining stage.
  if (game.final && (changed || item.until <= item.originalEnd)) return 0;
  return Math.min(
    item.expires,
    changed ? game.end : game.end + item.until - item.originalEnd,
  );
}

// Only a change detector. The single-game projection below rechecks access.
function revision(storage: DurableObjectStorage, game: string, app: DeviceApp) {
  const data = storage.sql
    .exec(
      "SELECT starts_at,ends_at,kind,status,time_zone,time_issue,archived_at,rink,dress_minutes,roll_call_confirmed_at," +
        // What a player's card says beside the time.
        " opponent,jersey,locker_room,goals_for,goals_against," +
        " (SELECT version FROM game_room_reports WHERE game_id=games.id) AS room_version," +
        " (SELECT group_concat(person_id) FROM game_duties WHERE game_id=games.id) AS duty_holders," +
        // Replies, publications and the MVP can change without a new arrival.
        // Crossing a stage also prompts a read even if nobody edits the game.
        " CASE WHEN ?1 THEN gameday_revision END AS team_revision," +
        " CASE WHEN ?1 THEN (?2 >= starts_at - 10800) + (?2 >= starts_at) + (?2 >= ends_at) END AS phase" +
        " FROM games WHERE id=?3",
      app === "gameday" ? 1 : 0,
      clock(),
      game,
    )
    .toArray()[0];
  return deviceKey(data ?? null);
}

export async function setActivity(
  storage: DurableObjectStorage,
  env: Env,
  app: DeviceApp,
  actor: Actor,
  session: string,
  expiresAt: number,
  command: ActivityCommand,
  read: Reader,
) {
  const key = prefix + deviceKey(app, actor.id, command.activity);
  if (command.action === "stop") {
    pending.get(storage)?.delete(key);
    if (storage.kv.get(key)) save(storage, key, null);
    return true;
  }
  if (command.teamView && app !== "gameday") return false;
  if (!activityConfigured(env, app)) return false;
  const game = command.plan.slice("game-".length);
  const now = clock();
  if (
    command.until <= now ||
    command.until > now + bound + 60 ||
    command.start > now + bound
  )
    return false;
  const credential = deviceKey(app, command.token);
  const previous = storage.kv.get<Registration>(key);
  if (previous && previous.game !== game) return false;
  const active = pending.get(storage) ?? new Map<string, Pending>();
  pending.set(storage, active);
  const request = deviceKey(command, session, expiresAt);
  let job = active.get(key);
  if (job?.request !== request) {
    job = { request, address: protect(env.SESSION_SECRET, key, command.token) };
    active.set(key, job);
  }
  let address: string;
  try {
    address = await job.address;
    const current = storage.kv.get<Registration>(key);
    if (active.get(key) !== job || previous?.version !== current?.version)
      return current?.credential === credential;
  } finally {
    if (active.get(key) === job) active.delete(key);
  }
  const input = read(actor, app, game);
  if (
    !input ||
    input.start > now + bound ||
    (app === "player" && (input.roll || input.teamTask || input.hasLineup))
  )
    return false;
  const others = Array.from(watches(storage))
    .filter(([k]) => k !== key)
    .map(([, x]) => x);
  if (
    others.length >= 128 ||
    others.filter((x) => x.member === actor.id && x.app === app).length >= 4 ||
    others.some((x) => x.credential === credential)
  )
    return false;
  const expires = Math.min(now + bound, Math.floor(expiresAt / 1000));
  // The rink the phone started with, in words, while the server can still see it.
  const from =
    sha256Hex(encoder.encode(input.place)) === command.venue
      ? rinkGuideFor(input.place) && placeWords(input.place)
      : previous?.venue === command.venue
        ? previous.from
        : undefined;
  const change = activityChange(input, command.venue, from);
  const basis = {
    expires,
    until: command.until,
    originalEnd: command.end,
    teamView: command.teamView,
  };
  const end = deadline(basis, input, change.rinkChanged);
  if (expires <= now || (end <= now && !input.final)) return false;
  const item: Registration = {
    app,
    member: actor.id,
    session,
    game,
    credential,
    address,
    version: crypto.randomUUID(),
    ...basis,
    deadline: end,
    venue: command.venue,
    ...(from && { from }),
    revision: revision(storage, game, app),
    // A card can change between the phone's last read and APNs assigning
    // its token. Matching start/end times don't confirm the score or counts.
    next: Math.max(now, Math.min(previous?.next ?? Infinity, end, now + 2)),
    verify: now,
    sent: "",
  };
  save(storage, key, item);
  return true;
}

export async function deliverActivities(
  storage: DurableObjectStorage,
  env: Env,
  authorize: Authorize,
  read: Reader,
) {
  const wake = nextActivity(storage);
  if (wake === null || wake > Date.now()) return;
  const due = Array.from(watches(storage))
    .filter(([, x]) => x.next <= clock())
    .sort((a, b) => a[1].next - b[1].next)
    .slice(0, 8);
  for (const [key, item] of due) {
    const now = clock();
    // An opt-out or rotation during a network call must always win.
    const current = () =>
      storage.kv.get<Registration>(key)?.version === item.version;
    const commit = (update: Registration | null) => {
      if (current()) save(storage, key, update);
    };
    if (!current()) continue;
    try {
      let change: ReturnType<typeof activityChange> | undefined;
      let end = item.deadline;
      const stamp = revision(storage, item.game, item.app);
      if (now < item.expires && (now < end || stamp !== item.revision)) {
        if (now < item.verify && stamp === item.revision) {
          commit({ ...item, next: Math.min(now + 60, end, item.verify) });
          continue;
        }
        const actor = await authorize(item.member, item.session);
        if (!current()) continue;
        const game =
          actor?.id === item.member ? read(actor, item.app, item.game) : null;
        if (
          game &&
          game.start < item.expires &&
          !(
            item.app === "player" &&
            (game.roll || game.teamTask || game.hasLineup)
          )
        ) {
          // A team card stops publishing attendance totals at puck drop.
          change = activityChange(
            item.teamView && now >= game.start
              ? { ...game, roll: undefined }
              : game,
            item.venue,
            item.from,
          );
          end = deadline(item, game, change.rinkChanged);
        }
      }
      const finish = !change || end <= now;
      const sent = deviceKey(change ?? null);
      const rollRefresh =
        (change?.roll ||
          (item.teamView && (change?.teamTask || change?.hasLineup))) &&
        (item.rollAt ?? 0) + 240 <= now;
      let next: Registration | null = finish
        ? null
        : {
            ...item,
            deadline: end,
            next: Math.min(now + 60, end),
            verify: now + 240,
            sent,
            revision: stamp,
          };
      if (finish || sent !== item.sent || rollRefresh) {
        const token = await openAddress(
          env.SESSION_SECRET,
          key,
          item.address,
        ).catch(() => null);
        if (!current()) continue;
        if (!token) {
          commit(null);
          continue;
        }
        const aps = finish
          ? { event: "end", timestamp: now, "content-state": {} }
          : {
              event: "update",
              timestamp: now,
              "stale-date": end,
              "content-state": { change: { ...change, checked: now } },
            };
        const outcome = await sendActivity(env, item.app, token, aps);
        if (
          outcome === "sent" &&
          next &&
          (change?.roll ||
            (item.teamView && (change?.teamTask || change?.hasLineup)))
        )
          next.rollAt = now;
        if (outcome === "retire") next = null;
        if (outcome === "retry" && !finish)
          next = { ...item, next: Math.min(now + 900, end), verify: now };
      }
      commit(next);
    } catch {
      // A temporary membership outage is not proof of a cancellation. Never
      // send cached counts or leave a broken registration spinning on an alarm.
      commit(
        now >= item.deadline || now >= item.expires
          ? null
          : { ...item, next: Math.min(now + 60, item.deadline) },
      );
    }
  }
}

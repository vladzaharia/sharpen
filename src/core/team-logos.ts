import { hex } from "../bytes";
import { LOGO_EMOJI_REFUSAL } from "../copy";
import { DiscordError, discordRequest } from "../discord";
import registered from "../discord-emoji-ids.json" with { type: "json" };
import type { Env } from "../env";
import { InputError } from "../model";
import { isSnowflake } from "../protocol";
import { imageProblem } from "../team/league/util";

// Application emojis are shared by every server, so team logos carry a server
// tag that scopes listing and the per-server cap.
export const TEAM_LOGOS_PER_SERVER = 25;
// The application holds 2000 emojis. Whatever it holds, logos never take the last 50 places; that total also
// counts earlier artwork of the set for as long as it stays beside the new.
export const EMOJI_PLACES = 2000 - 50;
// The set keeps its places even before all of it is uploaded.
export const TEAM_LOGO_BUDGET =
  EMOJI_PLACES - Object.keys(registered.emojis).length;
// A full set of logos and some second tries; one server cannot keep churning the shared application.
export const LOGO_UPLOADS_PER_DAY = 40;
// A place held by a request that never finished is given back after this long.
const HELD_MS = 2 * 60_000;
export const TEAM_LOGO_NAME = /^t[a-f\d]{10}_/;
export const LOGO_BYTES = 256 * 1024;

/** The path the logo route serves a team's logo at, keyed by its emoji id; null without a logo. */
export function teamLogoPath(emojiId: string | null) {
  return emojiId ? `/team-logos/${emojiId}.png` : null;
}

/** The one check of a team's stored logo emoji: a custom emoji id and a word name. */
export function logoEmoji(id: unknown, name: unknown) {
  if (
    typeof id !== "string" ||
    !isSnowflake(id) ||
    !/^\w{2,32}$/.test(String(name))
  )
    throw new InputError(LOGO_EMOJI_REFUSAL);
  return { id, name: String(name) };
}

/** A pasted custom emoji (`<:name:id>`) as the stored fields; empty means no emoji. */
export function parseLogoEmoji(raw: string) {
  if (!raw) return null;
  const found = /^<a?:(\w{2,32}):(\d{17,20})>$/.exec(raw);
  if (!found) throw new InputError(LOGO_EMOJI_REFUSAL);
  return logoEmoji(found[2], found[1]);
}

export type LogoSource = "upload" | "league";
export type LogoMime = "image/png" | "image/jpeg" | "image/gif";
export type Emoji = { id: string; name: string; animated?: boolean };
/** What a team stores about its logo; the effective emoji is `emojiId`. */
export type LogoState = {
  source: LogoSource;
  /** `logo_images.hash` of the upload, kept while unselected. */
  upload: string | null;
  /** League image hash, kept while unselected. */
  league: string | null;
  emojiId: string | null;
  emojiName: string | null;
};
type Sql = DurableObjectStorage["sql"];

type Kv = DurableObjectStorage["kv"];
type Held = { id: string; until: number };
export type LogoPlace = { id: string; others: number };

const held = (kv: Kv, key: string, now: number) =>
  (kv.get<Held[]>(key) ?? []).filter((place) => place.until > now);

/** Holds a place until it is given back; `others` is how many were already held. */
export function holdPlace(kv: Kv, key: string, now = Date.now()): LogoPlace {
  const open = held(kv, key, now);
  const id = crypto.randomUUID();
  kv.put(key, [...open, { id, until: now + HELD_MS }]);
  return { id, others: open.length };
}
export function freePlace(kv: Kv, key: string, id: string, now = Date.now()) {
  kv.put(
    key,
    held(kv, key, now).filter((place) => place.id !== id),
  );
}

const madeToday = (kv: Kv, now: number) =>
  (kv.get<number[]>("logo-made") ?? []).filter((at) => at > now - 86_400_000);

/** A server's place for one logo: refused when the day's emojis, made or in progress, are used up. */
export function reserveLogo(kv: Kv, now = Date.now()) {
  if (
    madeToday(kv, now).length + held(kv, "logo-open", now).length >=
    LOGO_UPLOADS_PER_DAY
  )
    throw new InputError("That is today's logo limit. Try again tomorrow.");
  return holdPlace(kv, "logo-open", now);
}
export function releaseLogo(
  kv: Kv,
  id: string,
  created: boolean,
  now = Date.now(),
) {
  freePlace(kv, "logo-open", id, now);
  if (created) kv.put("logo-made", [...madeToday(kv, now), now]);
}

export async function teamLogoPrefix(guildId: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(guildId),
  );
  return `t${hex(new Uint8Array(digest, 0, 5))}_`;
}

export function logoSlug(name: string) {
  return name
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 11)
    .replace(/_+$/g, "");
}

export function dataUrl(bytes: ArrayBuffer | Uint8Array, mime: string) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 0x8000)
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(binary)}`;
}

export function parseDataUrl(image: unknown): {
  bytes: Uint8Array<ArrayBuffer>;
  mime: LogoMime;
} {
  const match =
    typeof image === "string" && image.length <= 350000
      ? /^data:(image\/(?:png|jpeg|gif));base64,([A-Za-z\d+/]+=*)$/.exec(image)
      : null;
  if (!match) throw new InputError("Choose a PNG, JPEG, or GIF under 256 KB.");
  const bytes = Uint8Array.from(atob(match[2] ?? ""), (c) => c.charCodeAt(0));
  if (bytes.length > LOGO_BYTES)
    throw new InputError("Choose a PNG, JPEG, or GIF under 256 KB.");
  return { bytes, mime: match[1] as LogoMime };
}

export async function imageHash(bytes: Uint8Array<ArrayBuffer>) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

/** The image of the selected source: the effective logo. */
export function effectiveLogo(state: LogoState) {
  return {
    source: state.source,
    hash: state.source === "upload" ? state.upload : state.league,
    emojiId: state.emojiId,
    emojiName: state.emojiName,
  };
}

/**
 * Logo columns and the uploaded image store, inside the Workshop. Only the
 * selected source holds an emoji; `teams.logo_emoji_id` stays the effective
 * logo so every reader of it is untouched.
 */
export class TeamLogos {
  constructor(private sql: Sql) {}

  state(teamId: string): LogoState | null {
    const row = this.sql
      .exec<{
        logo_source: LogoSource;
        upload_image: string | null;
        league_image: string | null;
        logo_emoji_id: string | null;
        logo_emoji_name: string | null;
      }>(
        "SELECT logo_source, upload_image, league_image, logo_emoji_id, logo_emoji_name FROM teams WHERE id = ?",
        teamId,
      )
      .toArray()[0];
    return row
      ? {
          source: row.logo_source,
          upload: row.upload_image,
          league: row.league_image,
          emojiId: row.logo_emoji_id,
          emojiName: row.logo_emoji_name,
        }
      : null;
  }

  all(): Record<string, LogoState> {
    const out: Record<string, LogoState> = {};
    for (const { id } of this.sql
      .exec<{ id: string }>("SELECT id FROM teams")
      .toArray()) {
      const state = this.state(id);
      if (state) out[id] = state;
    }
    return out;
  }

  /** The emoji every team holds now: the reclaim "used" set. */
  used(): string[] {
    return this.sql
      .exec<{ id: string }>(
        "SELECT logo_emoji_id AS id FROM teams WHERE logo_emoji_id IS NOT NULL",
      )
      .toArray()
      .map((row) => row.id);
  }

  store(hash: string, bytes: ArrayBuffer, mime: string, now: number) {
    this.sql.exec(
      "INSERT OR IGNORE INTO logo_images (hash, bytes, content_type, created_at) VALUES (?, ?, ?, ?)",
      hash,
      bytes,
      mime,
      now,
    );
  }

  image(hash: string | null) {
    if (!hash) return null;
    const row = this.sql
      .exec<{ bytes: ArrayBuffer; content_type: string }>(
        "SELECT bytes, content_type FROM logo_images WHERE hash = ?",
        hash,
      )
      .toArray()[0];
    return row ? { bytes: row.bytes, mime: row.content_type } : null;
  }

  /**
   * Writes the logo columns in one step. `expect` is the emoji the caller read:
   * a team changed in between is refused, so the old emoji is reclaimed only by
   * the call that replaced it.
   */
  commit(
    teamId: string,
    expect: string | null,
    next: {
      source: LogoSource;
      upload: string | null;
      emoji: { id: string; name: string } | null;
    },
    now: number,
  ) {
    const state = this.state(teamId);
    if (!state) throw new InputError("Team not found.");
    if (state.emojiId !== expect)
      throw new InputError("The logo changed. Try again.");
    this.sql.exec(
      "UPDATE teams SET logo_source = ?, upload_image = ?, logo_emoji_id = ?, logo_emoji_name = ? WHERE id = ?",
      next.source,
      next.upload,
      next.emoji?.id ?? null,
      next.emoji?.name ?? null,
      teamId,
    );
    // Images no team keeps are dropped; an hour's grace keeps one just uploaded
    // for a team that is still being saved.
    this.sql.exec(
      "DELETE FROM logo_images WHERE created_at < ? AND hash NOT IN (SELECT upload_image FROM teams WHERE upload_image IS NOT NULL)",
      now - 3_600_000,
    );
  }

  /** A sync only records the league image; the chosen source stays. */
  setLeagueImage(teamId: string, hash: string | null) {
    this.sql.exec(
      "UPDATE teams SET league_image = ? WHERE id = ?",
      hash,
      teamId,
    );
  }

  /** Attaches a stored upload to a team being saved (an upload made before the team had an id). */
  adopt(teamId: string, hash: string) {
    if (!this.image(hash)) throw new InputError("Upload the logo again.");
    this.sql.exec(
      "UPDATE teams SET upload_image = ?, logo_source = 'upload' WHERE id = ?",
      hash,
      teamId,
    );
  }
}

/** What the route layer lends the orchestration: the Workshop's logo calls and the league image store. */
export type LogoPorts = {
  state(teamId: string): Promise<LogoState | null>;
  store(hash: string, bytes: ArrayBuffer, mime: string): Promise<void>;
  image(hash: string): Promise<{ bytes: ArrayBuffer; mime: string } | null>;
  leagueImage(
    hash: string,
  ): Promise<{ bytes: ArrayBuffer; mime: string } | null>;
  used(): Promise<string[]>;
  /** Checks the server may make a logo and holds its place, before Discord is called. */
  reserve(): Promise<LogoPlace>;
  release(id: string, created: boolean): Promise<void>;
  commit(
    teamId: string,
    expect: string | null,
    next: {
      source: LogoSource;
      upload: string | null;
      emoji: { id: string; name: string } | null;
    },
  ): Promise<void>;
};

const remove = (env: Env, id: string) =>
  discordRequest(
    "DELETE",
    `/applications/${env.DISCORD_APPLICATION_ID}/emojis/${id}`,
    undefined,
    env.DISCORD_BOT_TOKEN,
  ).catch((error: unknown) => {
    if (!(error instanceof DiscordError && error.status === 404)) throw error;
  });

/**
 * The application emoji for a logo image: reuses a finished upload, reclaims
 * the oldest unused logos at the per-server cap, and counts only team logos
 * against the application budget. Places in progress count, both this server's
 * and every server's. `created` says this call made the emoji.
 */
export async function ensureTeamEmoji(
  env: Env,
  guildId: string,
  teamName: string,
  image: string,
  ports: Pick<LogoPorts, "used" | "reserve" | "release">,
): Promise<{ emoji: Emoji; created: boolean }> {
  const slug = logoSlug(teamName);
  if (!slug)
    throw new InputError("Enter a team name before uploading its logo.");
  // Discord cannot replace an emoji image in place. A content-derived name
  // keeps previous references valid and reuses the image on retries.
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(image),
  );
  const prefix = await teamLogoPrefix(guildId);
  const emojiName = `${prefix}${slug}_${hex(new Uint8Array(digest, 0, 4))}`;
  const place = await ports.reserve();
  let created = false;
  try {
    const shared = env.WORKSHOPS.getByName("label-directory");
    const budget = await shared.logoBudgetHold();
    try {
      const emoji = await makeEmoji(
        env,
        prefix,
        emojiName,
        image,
        ports.used,
        place.others,
        budget.others,
      );
      created = emoji.created;
      return emoji;
    } finally {
      await shared.logoBudgetFree(budget.id);
    }
  } finally {
    await ports.release(place.id, created);
  }
}

async function makeEmoji(
  env: Env,
  prefix: string,
  emojiName: string,
  image: string,
  used: LogoPorts["used"],
  here: number,
  everywhere: number,
) {
  const existing = await discordRequest<{ items: Emoji[] }>(
    "GET",
    `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
    undefined,
    env.DISCORD_BOT_TOKEN,
  );
  const found = existing?.items.find((item) => item.name === emojiName);
  if (found) return { emoji: found, created: false };
  const items = existing?.items ?? [];
  const tagged = items.filter((item) => item.name.startsWith(prefix));
  const excess = tagged.length + here + 1 - TEAM_LOGOS_PER_SERVER;
  let removed = 0;
  if (excess > 0) {
    // The hour's grace keeps a logo uploaded for a team that is still being saved.
    const inUse = new Set(await used());
    const cutoff = BigInt(Date.now() - 3_600_000 - 1_420_070_400_000) << 22n;
    const stale = tagged
      .filter((item) => !inUse.has(item.id) && BigInt(item.id) < cutoff)
      .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
      .slice(0, excess);
    if (stale.length < excess)
      throw new InputError("This server has reached its team logo limit.");
    for (const item of stale) await remove(env, item.id);
    removed = stale.length;
  }
  const taken = everywhere - removed;
  if (
    items.filter((item) => TEAM_LOGO_NAME.test(item.name)).length + taken >=
      TEAM_LOGO_BUDGET ||
    items.length + taken >= EMOJI_PLACES
  )
    throw new InputError("Team logo uploads are unavailable right now.");
  const emoji = await discordRequest<Emoji>(
    "POST",
    `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
    { name: emojiName, image },
    env.DISCORD_BOT_TOKEN,
  );
  if (!emoji)
    throw new InputError("Team logo uploads are unavailable right now.");
  return { emoji, created: true };
}

/** A league image as a data URL; league bytes are untrusted, so type, size and dimensions are checked before any upload. */
function leagueDataUrl(stored: { bytes: ArrayBuffer; mime: string }) {
  const problem = imageProblem(new Uint8Array(stored.bytes));
  if (problem || !/^image\/(png|jpeg|gif)$/.test(stored.mime))
    throw new InputError("The league logo can't be used.");
  return dataUrl(stored.bytes, stored.mime);
}

/** A team can display a picked emoji. Only Discord's own record can establish
 * that this application emoji belongs to this server and may be deleted. */
async function reclaim(
  env: Env,
  guildId: string,
  ports: LogoPorts,
  oldId: string | null,
  newId: string | null,
) {
  if (!oldId || oldId === newId) return;
  const prefix = await teamLogoPrefix(guildId);
  const actual = await discordRequest<Emoji>(
    "GET",
    `/applications/${env.DISCORD_APPLICATION_ID}/emojis/${oldId}`,
    undefined,
    env.DISCORD_BOT_TOKEN,
  ).catch((error: unknown) => {
    if (error instanceof DiscordError && error.status === 404) return null;
    throw error;
  });
  if (actual?.id !== oldId || !actual.name.startsWith(prefix)) return;
  if ((await ports.used()).includes(oldId)) return;
  await remove(env, oldId);
}

/**
 * Commits a team's new logo state. When the commit refuses or throws, the
 * emoji just created for it is deleted unless something still references it;
 * a failed cleanup is logged and never replaces the original error.
 */
async function commitLogo(
  env: Env,
  ports: LogoPorts,
  teamId: string,
  expect: string | null,
  next: Parameters<LogoPorts["commit"]>[2],
) {
  try {
    await ports.commit(teamId, expect, next);
  } catch (error) {
    if (next.emoji && next.emoji.id !== expect) {
      try {
        const current = await ports.state(teamId);
        const used = await ports.used();
        if (current?.emojiId !== next.emoji.id && !used.includes(next.emoji.id))
          await remove(env, next.emoji.id);
      } catch (cleanup) {
        console.error("Couldn’t delete an unused team emoji", cleanup);
      }
    }
    throw error;
  }
}

/** A legacy upload has no stored bytes: copy the emoji's image before it is reclaimed. */
async function keepUpload(ports: LogoPorts, state: LogoState) {
  if (state.upload || !state.emojiId) return state.upload;
  const response = await fetch(
    `https://cdn.discordapp.com/emojis/${state.emojiId}.png?size=128`,
    { signal: AbortSignal.timeout(5000) },
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw new InputError("Team logo unavailable.");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > LOGO_BYTES) throw new InputError("Team logo too large.");
  const hash = await imageHash(bytes);
  await ports.store(hash, bytes.buffer as ArrayBuffer, "image/png");
  return hash;
}

/** Stores an upload and, for a saved team, makes it the team's one emoji. */
export async function uploadTeamLogo(
  env: Env,
  guildId: string,
  ports: LogoPorts,
  teamId: string | undefined,
  teamName: string,
  image: string,
) {
  const { bytes, mime } = parseDataUrl(image);
  const hash = await imageHash(bytes);
  const state = teamId ? await ports.state(teamId) : null;
  if (teamId && !state) throw new InputError("Team not found.");
  const { emoji, created } = await ensureTeamEmoji(
    env,
    guildId,
    teamName,
    image,
    ports,
  );
  try {
    await ports.store(hash, bytes.buffer as ArrayBuffer, mime);
  } catch (error) {
    if (created)
      await remove(env, emoji.id).catch((cleanup: unknown) => {
        console.error("Couldn’t delete an unused team emoji", cleanup);
      });
    throw error;
  }
  if (teamId && state) {
    await commitLogo(env, ports, teamId, state.emojiId, {
      source: "upload",
      upload: hash,
      emoji,
    });
    await reclaim(env, guildId, ports, state.emojiId, emoji.id);
  }
  return { emoji, hash };
}

/**
 * Selects a source for a saved team. The image is kept by the source it came
 * from; the target's emoji is created on demand and the old one reclaimed.
 */
export async function selectTeamLogo(
  env: Env,
  guildId: string,
  ports: LogoPorts,
  teamId: string,
  teamName: string,
  source: LogoSource,
) {
  const state = await ports.state(teamId);
  if (!state) throw new InputError("Team not found.");
  if (state.source === source && state.emojiId) return state;
  const stored =
    source === "upload"
      ? await ports.image(state.upload ?? "")
      : await ports.leagueImage(state.league ?? "");
  if (!stored)
    throw new InputError(
      source === "league"
        ? "No league logo to use."
        : "No uploaded logo to use.",
    );
  // Leaving a legacy upload: keep its image before its emoji is reclaimed.
  const upload =
    state.source === "upload" ? await keepUpload(ports, state) : state.upload;
  const { emoji } = await ensureTeamEmoji(
    env,
    guildId,
    teamName,
    source === "league"
      ? leagueDataUrl(stored)
      : dataUrl(stored.bytes, stored.mime),
    ports,
  );
  await commitLogo(env, ports, teamId, state.emojiId, {
    source,
    upload,
    emoji,
  });
  await reclaim(env, guildId, ports, state.emojiId, emoji.id);
  return ports.state(teamId);
}

/**
 * Removes the uploaded logo. The league logo takes over when the team has one;
 * otherwise the team has none.
 */
export async function removeUploadedLogo(
  env: Env,
  guildId: string,
  ports: LogoPorts,
  teamId: string,
  teamName: string,
) {
  const state = await ports.state(teamId);
  if (!state) throw new InputError("Team not found.");
  if (state.source === "upload") {
    const stored = await ports.leagueImage(state.league ?? "");
    const emoji = stored
      ? (
          await ensureTeamEmoji(
            env,
            guildId,
            teamName,
            leagueDataUrl(stored),
            ports,
          )
        ).emoji
      : null;
    await commitLogo(env, ports, teamId, state.emojiId, {
      source: "league",
      upload: null,
      emoji,
    });
    await reclaim(env, guildId, ports, state.emojiId, emoji?.id ?? null);
  } else {
    await commitLogo(env, ports, teamId, state.emojiId, {
      source: "league",
      upload: null,
      emoji: state.emojiId
        ? { id: state.emojiId, name: state.emojiName ?? "team" }
        : null,
    });
  }
  return ports.state(teamId);
}

/**
 * The league image of a team on the league source becomes its emoji after a
 * sync. Only the previous league emoji of this server is reclaimed, and only
 * when no team holds it: a built-in, an untagged or an uploaded emoji is never
 * deleted.
 */
export async function refreshLeagueLogo(
  env: Env,
  guildId: string,
  ports: LogoPorts,
  teamId: string,
  teamName: string,
) {
  const state = await ports.state(teamId);
  if (!state?.league) return state;
  const fromLeague =
    state.source === "league" ||
    (state.source === "upload" && !state.upload && !state.emojiId);
  if (!fromLeague) return state;
  const stored = await ports.leagueImage(state.league);
  if (!stored) throw new InputError("No league logo to use.");
  const { emoji } = await ensureTeamEmoji(
    env,
    guildId,
    teamName,
    leagueDataUrl(stored),
    ports,
  );
  if (emoji.id === state.emojiId && state.source === "league") return state;
  await commitLogo(env, ports, teamId, state.emojiId, {
    source: "league",
    upload: state.upload,
    emoji,
  });
  const prefix = await teamLogoPrefix(guildId);
  if (state.emojiName?.startsWith(prefix))
    await reclaim(env, guildId, ports, state.emojiId, emoji.id);
  return ports.state(teamId);
}

const listEmojis = async (env: Env) =>
  (
    await discordRequest<{ items: Emoji[] }>(
      "GET",
      `/applications/${env.DISCORD_APPLICATION_ID}/emojis`,
      undefined,
      env.DISCORD_BOT_TOKEN,
    )
  )?.items ?? [];

/** A server the bot has left gives its emojis back. Teams and stored images stay, for `restoreTeamEmojis`. */
export async function freeTeamEmojis(
  env: Env,
  guildId: string,
  ports: LogoPorts,
  teamIds: string[],
) {
  const prefix = await teamLogoPrefix(guildId);
  const mine = (await listEmojis(env)).filter((item) =>
    item.name.startsWith(prefix),
  );
  const kept = new Set<string>();
  for (const teamId of teamIds) {
    const state = await ports.state(teamId);
    const emoji = mine.find((item) => item.id === state?.emojiId);
    if (!state || !emoji || state.source !== "upload" || state.upload) continue;
    try {
      const upload = await keepUpload(ports, state);
      await ports.commit(teamId, emoji.id, {
        source: "upload",
        upload,
        emoji,
      });
    } catch {
      // The only copy of this image is the emoji.
      kept.add(emoji.id);
    }
  }
  for (const item of mine) if (!kept.has(item.id)) await remove(env, item.id);
  if (kept.size) throw new InputError("Team logo unavailable.");
}

/** Makes the emojis again for a server the bot has returned to. */
export async function restoreTeamEmojis(
  env: Env,
  guildId: string,
  ports: LogoPorts,
  teams: { id: string; name: string }[],
) {
  const prefix = await teamLogoPrefix(guildId);
  const existing = new Set((await listEmojis(env)).map((item) => item.id));
  for (const { id, name } of teams) {
    const state = await ports.state(id);
    if (
      !state?.emojiId ||
      !state.emojiName?.startsWith(prefix) ||
      existing.has(state.emojiId)
    )
      continue;
    const stored =
      state.source === "upload"
        ? await ports.image(state.upload ?? "")
        : await ports.leagueImage(state.league ?? "");
    const emoji = stored
      ? (
          await ensureTeamEmoji(
            env,
            guildId,
            name,
            state.source === "league"
              ? leagueDataUrl(stored)
              : dataUrl(stored.bytes, stored.mime),
            ports,
          )
        ).emoji
      : null;
    await commitLogo(env, ports, id, state.emojiId, {
      source: state.source,
      upload: state.upload,
      emoji,
    });
  }
}

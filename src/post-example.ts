// The next post as Discord will get it, for the page that sets it. It calls the builders
// that the sending calls, stores nothing and sends nothing.
import { KIND_NAMES } from "./copy";
import type { Core } from "./core/module";
import { webUrl } from "./discord-layout";
import { InputError } from "./errors";
import type { HollowStock } from "./hollows";
import { productionOrigins } from "./hosts";
import type { Reservation, SessionConfig } from "./model";
import { PICTURE_FILE } from "./pictures/spec";
import { type Painter, previewPicture } from "./pictures/store";
import type { Message } from "./protocol";
import { renderSession } from "./sharpening/discord-session";
import { sessionGame } from "./sharpening/words";
import { followedRinks, PACKS } from "./stick-puck/packs";
import { arenaWeekOf } from "./stick-puck/posts";
import { arenaMessage } from "./stick-puck/render";
import { publishAt, weekStarts } from "./stick-puck/schedule";
import { kindChannel, spSettings } from "./stick-puck/settings";
import { skatingOf } from "./stick-puck/times";
import { SESSION_KINDS } from "./stick-puck/types";
import type { CardGame } from "./team/card";
import { gameDayMessage, nudgeMessage } from "./team/dm-messages";
import { type GameRow, gamePosts } from "./team/games";
import { cardUrl, gameDayDueAt, nudgeDueAt } from "./team/nudges";
import { candidates, cardOpensAt, gameTicket, quietTimes } from "./team/posts";
import { teamRoom } from "./team/rink/room";
import { publishedSpot, readRoster } from "./team/roster";
import { gameSettings } from "./team/settings";
import { timeZoneName } from "./zones";

export const EXAMPLE_KINDS = [
  "card",
  "lineup",
  "reminder",
  "nudge",
  "session",
  "week",
] as const;
export type ExampleKind = (typeof EXAMPLE_KINDS)[number];

export type ExampleImage = { src: string; alt: string };
export type ExampleButton = {
  label?: string;
  emoji?: string;
  style: number;
};
/** A component as it is drawn: no press, no address but a picture's on our own hosts. */
export type ExamplePart =
  | { type: "box"; accent?: number; parts: ExamplePart[] }
  | { type: "text"; text: string }
  | { type: "section"; text: string; image?: ExampleImage }
  | { type: "gallery"; images: ExampleImage[] }
  | { type: "separator" }
  | { type: "buttons"; buttons: ExampleButton[] }
  | { type: "select"; label: string };

export type ExampleSent = {
  key: string;
  label: string;
  at: number;
  channelId: string | null;
  messageId: string | null;
};
export type PostExample = {
  timeZone: string;
  guildId: string | null;
  /** Null where nothing real would be posted. */
  post: {
    parts: ExamplePart[];
    at: number;
    channelId: string | null;
    /** Real, but not the post that goes out next. */
    sample?: true;
  } | null;
  out: ExampleSent[];
};

/** What the form holds and has not saved. */
export type ExampleTyped = {
  kind: ExampleKind;
  team?: string;
  zone?: string;
  postDay?: number;
  postHour?: number;
};

const bad = () => new InputError("Invalid request.");

/** What a read costs on top: the kinds whose post has a drawn picture. */
export const drawingUnits = (kind: ExampleKind) =>
  kind === "reminder" || kind === "nudge" ? 0 : 8;

/** The query of the read, checked. A value that is not given is the saved one. */
export function exampleInput(
  given: Record<string, string | undefined>,
): ExampleTyped {
  const kind = given.example as ExampleKind;
  if (!EXAMPLE_KINDS.includes(kind)) throw bad();
  const whole = (value: string | undefined, low: number, high: number) => {
    if (value === undefined) return undefined;
    if (!/^\d{1,2}$/.test(value)) throw bad();
    const number = Number(value);
    if (number < low || number > high) throw bad();
    return number;
  };
  if (given.team !== undefined && !/^[\w-]{1,64}$/.test(given.team))
    throw bad();
  return {
    kind,
    team: given.team,
    zone: given.zone === undefined ? undefined : timeZoneName(given.zone),
    postDay: whole(given.postDay, 1, 7),
    postHour: whole(given.postHour, 0, 23),
  };
}

const ownImage = (url: string) => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const ours = [new URL(webUrl("/", "")).origin, ...productionOrigins()];
  return ours.includes(parsed.origin) &&
    /^\/(league-logos|team-logos)\//.test(parsed.pathname)
    ? parsed.pathname
    : undefined;
};

/** Words for the marks Discord would turn into words. */
export type Names = { role: (id: string) => string; now: number; zone: string };

const TIME_STYLES: Record<string, Intl.DateTimeFormatOptions> = {
  t: { timeStyle: "short" },
  T: { timeStyle: "medium" },
  d: { dateStyle: "short" },
  D: { dateStyle: "long" },
  f: { dateStyle: "medium", timeStyle: "short" },
  F: { dateStyle: "full", timeStyle: "short" },
};
const relative = (seconds: number) => {
  const format = new Intl.RelativeTimeFormat("en", { numeric: "always" });
  const size = Math.abs(seconds);
  const [unit, length] =
    size >= 86400
      ? (["day", 86400] as const)
      : size >= 3600
        ? (["hour", 3600] as const)
        : (["minute", 60] as const);
  return format.format(Math.round(seconds / length), unit);
};

export function exampleWords(text: string, { role, now, zone }: Names) {
  return text
    .replace(/\[([^\]]*)\]\(<?https?:[^)]*\)/g, "$1")
    .replace(/<https?:[^>\s]*>|https?:\/\/\S+/g, "")
    .replace(/<#\d+>/g, "#channel")
    .replace(/<t:(\d+)(?::([tTdDfFR]))?>/g, (_, at, style = "f") =>
      style === "R"
        ? relative(Number(at) - now)
        : new Intl.DateTimeFormat("en-US", {
            ...TIME_STYLES[style],
            timeZone: zone,
          }).format(Number(at) * 1000),
    )
    .replace(/<@&(\d+)>/g, (_, id) => `@${role(id)}`)
    .replace(/<@!?\d+>/g, "@member");
}

type Raw = {
  type: number;
  content?: string;
  components?: Raw[];
  accessory?: Raw;
  media?: { url: string };
  items?: { media: { url: string }; description?: string }[];
  description?: string;
  accent_color?: number | null;
  label?: string;
  style?: number;
  emoji?: { name?: string; id?: string };
  placeholder?: string;
};

/** The components of a built message as parts. `picture` is the drawn file it names. */
export function exampleParts(
  message: Message,
  names: Names,
  picture?: string,
): ExamplePart[] {
  const image = (
    url: string | undefined,
    alt: string | undefined,
  ): ExampleImage | undefined => {
    const src = url?.startsWith("attachment://")
      ? picture
      : url && ownImage(url);
    return src ? { src, alt: alt ?? "" } : undefined;
  };
  const words = (content = "") => exampleWords(content, names);
  const part = (raw: Raw): ExamplePart | undefined => {
    switch (raw.type) {
      case 17:
        return {
          type: "box",
          accent: raw.accent_color ?? undefined,
          parts: parts(raw.components),
        };
      case 10:
        return { type: "text", text: words(raw.content) };
      case 9:
        return {
          type: "section",
          text: (raw.components ?? [])
            .map((one) => words(one.content))
            .join("\n"),
          image: image(raw.accessory?.media?.url, raw.accessory?.description),
        };
      case 12: {
        const images = (raw.items ?? []).flatMap(
          (item) => image(item.media.url, item.description) ?? [],
        );
        return images.length ? { type: "gallery", images } : undefined;
      }
      case 14:
        return { type: "separator" };
      case 1: {
        const all = raw.components ?? [];
        const select = all.find((one) => one.type !== 2);
        if (select) return { type: "select", label: words(select.placeholder) };
        return {
          type: "buttons",
          buttons: all.map((one) => ({
            label: one.label,
            emoji: one.emoji?.name,
            style: one.style ?? 2,
          })),
        };
      }
      default:
        return undefined;
    }
  };
  const parts = (all: Raw[] = []) => all.flatMap((raw) => part(raw) ?? []);
  return parts(message.components as unknown as Raw[]);
}

export const roleNames = (core: Core) => (id: string) =>
  core.storage.sql
    .exec<{ name: string }>(
      "SELECT teams.name FROM team_roles JOIN teams ON teams.id = team_roles.team_id WHERE team_roles.role_id = ?",
      id,
    )
    .toArray()[0]?.name ?? "role";

/** What the server has, for the builders to read. */
export type ExampleSources = {
  core: Core;
  guildId: string | undefined;
  zone: string;
  running: { team: boolean; sharpening: boolean; ice: boolean };
  bookings: (sessionId: string) => Reservation[];
  stock: () => HollowStock[];
  painter: () => Painter;
};

const sessionDay = (at: number, zone: string) =>
  new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: zone,
  }).format(at * 1000);

type Built = {
  message: Message;
  at: number;
  channelId: string | null;
  zone: string;
  /** The zone the post's own times are written in, where it is not `zone`. */
  wordsZone?: string;
  sample?: true;
};
type ExampleGame = GameRow & CardGame & { locker_room: string };

const GAME_BY_ID =
  "SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name FROM games JOIN teams ON teams.id = games.team_id WHERE games.id = ?";

/** A game's post: of the team asked for, or the next of any team. */
function gameExample(
  { core, guildId, running }: ExampleSources,
  typed: ExampleTyped,
  now: number,
): Built | null {
  if (!running.team) return null;
  const { sql } = core.storage;
  const team = typed.team;
  if (team && !sql.exec("SELECT 1 FROM teams WHERE id = ?", team).toArray()[0])
    throw bad();
  const time = quietTimes(core);
  if (!time) return null;
  // The sender's own list. A card or lineup post also needs somewhere to go; a DM does not.
  const posted = typed.kind === "card" || typed.kind === "lineup";
  const next = candidates(core, now)
    .filter((one) => !team || one.team_id === team)
    .filter((one) => !posted || one.planned || one.channel_id)
    .sort((a, b) => a.starts_at - b.starts_at)[0];
  if (!next) return null;
  const game = sql.exec<ExampleGame>(GAME_BY_ID, next.id).one();
  const settings = gameSettings(sql, game.team_id);
  if (typed.kind === "card" || typed.kind === "lineup") {
    if (
      typed.kind === "lineup" &&
      readRoster(sql, game.id)?.state !== "published"
    )
      return null;
    // A stored card stands where it went; else the team's channel of today.
    const stored = gamePosts(sql, game, time).find((one) => one.key === "card");
    const channelId = stored?.channelId ?? next.channel_id;
    if (!channelId) return null;
    const at = Math.max(now, cardOpensAt(sql, game, time));
    const message = gameTicket(core, game, at, Boolean(settings.ping_role));
    return message && { message, at, channelId, zone: time.timeZone };
  }
  const room = teamRoom(sql, game.id, now);
  if (!room || !guildId) return null;
  if (typed.kind === "nudge") {
    const at = nudgeDueAt(sql, game, time, now);
    if (at === undefined) return null;
    return {
      message: nudgeMessage(game, guildId, null, room),
      at,
      channelId: null,
      zone: time.timeZone,
    };
  }
  const at = gameDayDueAt(sql, game, time, now);
  if (at === undefined) return null;
  const published = readRoster(sql, game.id)?.state === "published";
  const going = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM availability WHERE game_id = ? AND status = 'in' ORDER BY person_id LIMIT 1",
      game.id,
    )
    .toArray()[0];
  // With the lineup out, the words are one player's own; nobody in means nobody is sent it.
  if (published && !going) return null;
  return {
    message: gameDayMessage(
      game,
      guildId,
      cardUrl(core, guildId, game.id),
      null,
      going ? publishedSpot(sql, game.id, going.person_id) : undefined,
      undefined,
      room,
    ),
    at,
    channelId: null,
    zone: time.timeZone,
  };
}

function sessionExample(
  sources: ExampleSources,
  typed: ExampleTyped,
  now: number,
): { built: Built | null; out: ExampleSent[] } {
  const { core, running } = sources;
  if (!running.sharpening) return { built: null, out: [] };
  const { sql } = core.storage;
  const zone = typed.zone ?? sources.zone;
  const next = sql
    .exec<{ config: string }>(
      "SELECT config FROM sessions WHERE COALESCE(json_extract(config, '$.cancelled'), 0) = 0 AND json_extract(config, '$.startsAt') > ? ORDER BY json_extract(config, '$.startsAt') LIMIT 3",
      now,
    )
    .toArray()
    .map((row) => JSON.parse(row.config) as SessionConfig)
    .map((config) => ({
      config,
      at: config.publishAt ?? now,
      sent: sql
        .exec<{ channel_id: string; message_id: string }>(
          "SELECT channel_id, message_id FROM posts WHERE id = ? AND message_id IS NOT NULL",
          config.id,
        )
        .toArray()[0],
    }));
  const out = next.map(({ config, at, sent }) => ({
    key: config.id,
    label: sessionDay(config.startsAt, zone),
    at,
    channelId: sent?.channel_id ?? config.channelId,
    messageId: sent?.message_id ?? null,
  }));
  // The next that has not gone out; with every one out, the soonest as it reads now.
  const first = next.find((one) => !one.sent) ?? next[0];
  if (!first) return { built: null, out };
  const { config } = first;
  const at = Math.max(now, first.at);
  return {
    built: {
      message: renderSession(
        config,
        sources.bookings(config.id),
        at,
        { zone, game: sessionGame(sql, config, zone) },
        sources.stock(),
      ),
      at,
      channelId: config.channelId,
      zone,
    },
    out,
  };
}

function weekExample(
  { core, running, zone }: ExampleSources,
  typed: ExampleTyped,
  now: number,
): { built: Built | null; out: ExampleSent[] } {
  const none = { built: null, out: [] };
  if (!running.ice) return none;
  const settings = spSettings(core.storage.sql);
  if (!settings.area) return none;
  const pack = PACKS[settings.area];
  const rinks = followedRinks(pack, settings);
  // A week goes to the channel of its kind; without one the sender posts none.
  const kinds = SESSION_KINDS.flatMap((kind) => {
    const channelId = kindChannel(core, kind);
    return channelId ? [{ kind, channelId }] : [];
  });
  const day = typed.postDay ?? settings.postDay;
  const hour = typed.postHour ?? settings.postHour;
  const weeks = weekStarts(now * 1000, pack).map((monday) => ({
    monday,
    at: Math.floor(publishAt(monday, day, hour, zone) / 1000),
  }));
  const coming = weeks.filter((week) => week.at > now);
  // The weeks still to go out, then the week now on: a week is read only shortly before.
  const found = [...coming, ...weeks.filter((one) => one.at <= now)].flatMap(
    (week) =>
      kinds.flatMap(({ kind, channelId }) => {
        const at = Math.max(now, week.at);
        // One post per arena: the first followed one with times still ahead.
        const arena = rinks
          .map((one) =>
            arenaWeekOf(core, pack.id, week.monday, one.id, at * 1000, kind),
          )
          .find((one) =>
            one?.sessions.some((session) => session.startsAt > at),
          );
        return arena ? [{ week, at, kind, channelId, arena }] : [];
      }),
  );
  // A week is read only shortly before, so a coming one is listed for every channel with a post to show.
  const out = coming.flatMap((week) =>
    kinds.flatMap(({ kind, channelId }) => {
      const post = found.find((one) => one.kind === kind);
      if (!post) return [];
      const { name } = post.arena.rink;
      return [
        {
          key: `${kind}:${week.monday}`,
          label: kinds.length > 1 ? `${KIND_NAMES[kind]}, ${name}` : name,
          at: week.at,
          channelId,
          messageId: null,
        },
      ];
    }),
  );
  const first = found[0];
  if (!first) return { built: null, out };
  const { week, at, channelId, arena } = first;
  return {
    built: {
      message: arenaMessage(arena, skatingOf(core, arena)),
      at,
      channelId,
      zone,
      wordsZone: pack.timeZone,
      sample: week === coming[0] ? undefined : true,
    },
    out,
  };
}

const base64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/** The drawn picture, or none: a post reads without it when it cannot be drawn now. */
async function examplePicture(sources: ExampleSources, message: Message) {
  const spec = message.pictures?.[0];
  if (
    !spec ||
    !JSON.stringify(message).includes(`attachment://${PICTURE_FILE}`)
  )
    return;
  try {
    const bytes = await previewPicture(sources.core, spec, sources.painter());
    return `data:image/png;base64,${base64(bytes)}`;
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "picture_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

/** Reads only: nothing is stored, queued or sent. */
export async function postExample(
  sources: ExampleSources,
  typed: ExampleTyped,
): Promise<PostExample> {
  const now = Math.floor(Date.now() / 1000);
  const { built, out } =
    typed.kind === "session"
      ? sessionExample(sources, typed, now)
      : typed.kind === "week"
        ? weekExample(sources, typed, now)
        : { built: gameExample(sources, typed, now), out: [] };
  const answer: PostExample = {
    timeZone: built?.zone ?? typed.zone ?? sources.zone,
    guildId: sources.guildId ?? null,
    post: null,
    out,
  };
  if (!built) return answer;
  const picture = await examplePicture(sources, built.message);
  answer.post = {
    parts: exampleParts(
      built.message,
      // Discord counts from when it is read; the post is first read when it arrives.
      {
        role: roleNames(sources.core),
        now: built.at,
        zone: built.wordsZone ?? built.zone,
      },
      picture,
    ),
    at: built.at,
    channelId: built.channelId,
    sample: built.sample,
  };
  return answer;
}

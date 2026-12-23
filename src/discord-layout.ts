import {
  ButtonBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from "@discordjs/builders";
import { OPEN_SHARPEN } from "./copy";
import { APPS } from "./core/apps";
import {
  componentEmoji,
  type EmojiName,
  lineEmoji,
  pairEmoji,
  positionEmoji,
} from "./emojis";
import { hostMode, internalPath, publicUrl } from "./hosts";
import { escapeMarkdown, escapeText } from "./markdown";
import { CANONICAL_ORIGIN } from "./origin";
import {
  isSnowflake,
  type Message,
  type MessageRows,
  noMentions,
} from "./protocol";
import { linkSignature } from "./server-link";

export const COMPONENTS_V2 = 1 << 15;
export { escapeMarkdown, escapeText };

let web = { origin: CANONICAL_ORIGIN, guildId: "" };
// Rendering is synchronous, so the request's origin and server apply to every message built inside run.
export function withWebOrigin<T>(
  origin: string | undefined,
  guildId: string | undefined,
  run: () => T,
): T {
  const previous = web;
  web = { origin: origin ?? previous.origin, guildId: guildId ?? "" };
  try {
    return run();
  } finally {
    web = previous;
  }
}
/** A message built outside an interaction (a post, an alert, a notice) links into its own server. A storage with no server of its own links to none: it never borrows the configured one. */
export function forServer<T>(
  storage: { kv: { get<V = unknown>(key: string): V | undefined } },
  run: () => T,
): T {
  const guildId = storage.kv.get<string>("guild-id");
  return isSnowflake(guildId)
    ? withWebOrigin(undefined, guildId, run)
    : withWebOrigin(undefined, "", run);
}
/** The one link builder for the bot. A server is named by a snowflake and the proof that Sharpen issued the link. The link goes straight to the host that owns the page; the home link `/` is the launcher on go. One origin keeps the path as it is. */
export function webUrl(path: string, guildId = web.guildId) {
  let full = path;
  if (isSnowflake(guildId)) {
    const signature = linkSignature(guildId);
    full = `${path}${path.includes("?") ? "&" : "?"}guild=${guildId}${signature ? `&sig=${signature}` : ""}`;
  }
  let split = false;
  try {
    split = hostMode(new URL(web.origin).hostname) !== "single";
  } catch {}
  if (!split) return `${web.origin}${full}`;
  return publicUrl(path === "/" ? `/go${full.slice(1)}` : full, web.origin);
}
/** Open Sharpen on one Player app page, for the person who pressed. It names the server and nothing personal; none outside a server. */
function playerLink(path: string, guildId = web.guildId) {
  if (!isSnowflake(guildId)) return undefined;
  return new ButtonBuilder()
    .setStyle(5)
    .setLabel(OPEN_SHARPEN)
    .setURL(webUrl(path, guildId))
    .toJSON();
}
// Read when a link is built: the registry and this file import each other.
const playerRoute = () => APPS.find((app) => app.id === "player")?.route ?? "";
export const playerProfileLink = (guildId?: string) =>
  playerLink(`${playerRoute()}/profile`, guildId);
export const playerSharpeningLink = (guildId?: string) =>
  playerLink(`${playerRoute()}/sharpening`, guildId);
export const playerGameLink = (gameId: string, guildId?: string) =>
  playerLink(`${playerRoute()}/games/${encodeURIComponent(gameId)}`, guildId);
declare global {
  // Set only by the test setup, which sees every message a builder returns, also inside a Durable Object.
  var __messageBuilt: ((message: Message) => void) | undefined;
}
export const built = (message: Message) => {
  globalThis.__messageBuilt?.(message);
  return message;
};
/** How much of a message's text is shown before the rest is cut. */
const TEXT_LIMIT = 3800;
export const fitsMessage = (title: string, lines: string[]) =>
  title.length + 4 + lines.join("\n").length <= TEXT_LIMIT;
export type MessageImage = { url: string; description: string };
export function richMessage(
  title: string,
  lines: string[],
  rows: MessageRows = [],
  images: MessageImage[] = [],
  color = 0x28a07c,
): Message {
  const visible: string[] = [];
  let length = title.length + 4;
  for (const line of lines) {
    if (length + line.length > TEXT_LIMIT) break;
    visible.push(line);
    length += line.length + 1;
  }
  if (visible.length < lines.length)
    visible.push(`… ${lines.length - visible.length} more`);
  const text = new TextDisplayBuilder().setContent(
    visible.length ? `## ${title}\n${visible.join("\n")}` : `## ${title}`,
  );
  const container = new ContainerBuilder().setAccentColor(color);
  if (images.length === 1 && images[0]) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(text)
        .setThumbnailAccessory(
          new ThumbnailBuilder()
            .setURL(images[0].url)
            .setDescription(images[0].description),
        ),
    );
  } else {
    container.addTextDisplayComponents(text);
    if (images.length)
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(
          images
            .slice(0, 10)
            .map((img) =>
              new MediaGalleryItemBuilder()
                .setURL(img.url)
                .setDescription(img.description),
            ),
        ),
      );
  }
  for (const row of messageRows(rows)) container.addActionRowComponents(row);
  return built({
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  });
}

const LINK_STYLE = 5;
/** One container: a Section whose text is "### title" and whose accessory is a link button (when link is given),
 *  then one text display per block, then `rows` through messageRows. No truncation: callers measure. noMentions. */
export function linkedMessage(
  title: string,
  link: { label: string; url: string } | null,
  blocks: string[],
  rows: MessageRows = [],
  color = 0x28a07c,
): Message {
  const heading = new TextDisplayBuilder().setContent(`### ${title}`);
  const container = new ContainerBuilder().setAccentColor(color);
  if (link) {
    const button = new ButtonBuilder()
      .setStyle(LINK_STYLE)
      .setLabel(link.label)
      .setURL(link.url);
    const emoji = componentEmoji(linkEmoji(link.url));
    if (emoji) button.setEmoji(emoji);
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(heading)
        .setButtonAccessory(button),
    );
  } else container.addTextDisplayComponents(heading);
  for (const block of blocks)
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(block),
    );
  for (const row of messageRows(rows)) container.addActionRowComponents(row);
  return built({
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  });
}

/** Text characters of every text display, and every component counted recursively (accessories included). */
export function messageSize(message: Message): {
  text: number;
  components: number;
} {
  const size = { text: 0, components: 0 };
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const part = node as {
      type?: number;
      content?: string;
      components?: unknown[];
      accessory?: unknown;
    };
    if (typeof part.type === "number") size.components++;
    if (part.type === 10) size.text += part.content?.length ?? 0;
    part.components?.forEach(visit);
    visit(part.accessory);
  };
  message.components?.forEach(visit);
  return size;
}

const ring = (id = ""): EmojiName =>
  id.startsWith("fire") ? "fire_ring" : "radius_ring";
type ActionEmoji = EmojiName | ((rest: string[]) => EmojiName | undefined);
const anyOf = (emoji: EmojiName, actions: string[]) =>
  actions.map((action) => [action, emoji] as const);
// Team components are `tm:<scope>:<subject>:<action>[:<arg>]`, and in a DM `tm:dm:<guildId>:<subject>:<action>`.
// `apply` shows its destination slot: a position, `goalie`, `line-<n>` or `pair-<n>`.
const applyEmoji = (slot: string[]) => {
  // An alert's Move In carries a check after a dot: `pair-1.<check>`.
  const arg = (slot[0] ?? "").split(".")[0] ?? "";
  const [, kind, number] = /^(line|pair)-(\d)$/.exec(arg) ?? [];
  if (kind) return (kind === "line" ? lineEmoji : pairEmoji)(Number(number));
  if (arg === "goalie") return "goalie_start";
  return /^(?:[cwdgs]|any)$/.test(arg) ? positionEmoji(arg) : undefined;
};
const TEAM_ACTION: Record<string, ActionEmoji> = Object.fromEntries([
  ...anyOf("answer_in", [
    "in",
    "in-other",
    "still-in",
    "stay",
    "sub-accept",
    "event-in",
  ]),
  ...anyOf("answer_maybe", ["maybe", "event-maybe"]),
  ...anyOf("answer_out", [
    "out",
    "event-out",
    "sub-decline",
    "drop",
    "drop-confirm",
    "drop-maybe",
    "games",
    "out-other",
    "cant-do-it",
  ]),
  ...anyOf("answer_late", ["late"]),
  ...anyOf("cancel", [
    "cancel",
    "cancel-confirm",
    "train-away-cancel",
    "group-away-cancel",
    "group-focus-cancel",
    "train-ice-cancel",
    "group-ice-cancel",
  ]),
  ...anyOf("calendar", ["train-ice", "group-ice"]),
  ...anyOf("request", ["train-ice-run", "group-ice-run"]),
  ...anyOf("next", ["train-ice-ask", "group-ice-ask"]),
  ...anyOf("back", ["train-ice-back", "group-ice-back"]),
  ...anyOf("undo", ["all-undo"]),
  ...anyOf("note", ["note"]),
  ...anyOf("positions", ["ranks"]),
  ...anyOf("pos_s", ["ranks-skater"]),
  ...anyOf("pos_g", ["ranks-goalie"]),
  ...anyOf("reminder", ["reminders", "nudge"]),
  ...anyOf("game_manage", ["manage", "game"]),
  ...anyOf("people", ["answers"]),
  ...anyOf("game_day", ["gameday"]),
  ...anyOf("locker", ["rink-room", "share-room"]),
  ...anyOf("game", ["card", "my-games"]),
  ...anyOf("lineup_rebuild", ["rebuild", "rebuild-confirm"]),
  ...anyOf("roster_spare", ["add-spare"]),
  ...anyOf("roster_scratch", ["scratch"]),
  ...anyOf("roster_sub", [
    "find-sub",
    "find-goalie",
    "add-sub",
    "ask-selected",
    "ask-more",
    "add-walkin",
    "ask-all",
    "ask-available",
    "ask-order",
    "sub-list",
    "sub-prefs",
  ]),
  // Stopping the asking cancels no session, and no other emoji means it.
  ["stop-asking", () => undefined],
  // Clear is not Cancel, and no other emoji means clearing a number: the button keeps its words alone.
  ["phone-clear", () => undefined],
  ["sub-block", () => undefined],
  ["sub-unblock", () => undefined],
  ["phone-change", () => undefined],
  ...anyOf("answer_in", ["move-in", "in-anyway"]),
  ...anyOf("lineup_published", ["publish-anyway"]),
  ...anyOf("waitlist", ["to-waitlist"]),
  ...anyOf("mvp", ["mvp"]),
  ...anyOf("roll_here", ["confirm-roll"]),
  ...anyOf("sync", ["sync", "retry"]),
  ...anyOf("link_linked", ["claim", "link"]),
  ...anyOf("link_unlinked", ["not-me", "unlink"]),
  ...anyOf("link_suggested", ["ask-access"]),
  ...anyOf("stats", ["stats", "season", "game-stats", "leaders"]),
  ...anyOf("film", ["film"]),
  ...anyOf("history", [
    "train-away-log",
    "group-away-log",
    "train-log",
    "group-log",
    "train-usage",
    "group-usage",
    "train-scrimmages",
    "group-scrimmages",
    "train-focus-recap",
    "group-focus-recap",
  ]),
  ...anyOf("people", ["train-players", "group-players"]),
  ...anyOf("complete", [
    "train-complete",
    "group-complete",
    "train-away-finish",
    "group-away-finish",
    "train-away-set",
    "group-away-set",
  ]),
  ...anyOf("game_day", [
    "train-prep",
    "group-prep",
    "group-focus",
    "train-focus-game",
  ]),
  ...anyOf("stats", [
    "train-review",
    "train-scrim-note",
    "group-scrim-note",
    "train-focus",
    "group-review",
    "group-scout",
    "train-coaching",
    "group-coaching",
    "group-why-lines",
  ]),
  ...anyOf("next", ["next"]),
  ...anyOf("back", ["back"]),
  ...anyOf("activity", ["profile"]),
  ...anyOf("rules", ["rules", "appeals"]),
  ...anyOf("susp_active", ["add-susp"]),
  ...anyOf("elig_approved", ["approve"]),
  ...anyOf("appeal", ["appeal-sent", "appeal", "appeal-confirm"]),
  ...anyOf("reserved", ["reserve", "reserve-confirm"]),
  ["apply", applyEmoji],
  ["apply-anyway", applyEmoji],
]);
const teamAction =
  (at: number): ActionEmoji =>
  (rest) => {
    const emoji = TEAM_ACTION[rest[at] ?? ""];
    return typeof emoji === "function" ? emoji(rest.slice(at + 1)) : emoji;
  };
// Link buttons carry no custom id. Rink footage and shift charts have
// their own destinations even when the session has no league game.
const LINK_DESTINATION: [RegExp, EmojiName][] = [
  [/^\/rinks\/[^/]+$/, "venue"],
  [/^\/dashboard/, "dashboard"],
  [/^\/teams/, "team"],
  [/^\/league/, "league"],
  [/^\/games\//, "game"],
  [/^\/apps\/gameday/, "game_day"],
  [/^\/apps\/player/, "sharpen"],
  [/^\/rules/, "rules"],
  [/^\/dashboard/, "dashboard"],
  [/^\/(?:go)?$/, "sharpen"],
];
export const linkEmoji = (url: string): EmojiName => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "league";
  }
  if (
    /^\/apps\/player\/games\/[^/]+$/.test(internalPath(parsed)) &&
    parsed.searchParams.get("tab") === "rink"
  )
    return "rink";
  if (parsed.hostname === "discord.com") return "servers";
  if (
    parsed.origin === "https://www.youtube.com" &&
    parsed.pathname === "/watch"
  )
    return "rink";
  if (parsed.origin === "https://skyblue-hockey.pages.dev") return "stats";
  return (
    LINK_DESTINATION.find(([pattern]) =>
      pattern.test(internalPath(parsed)),
    )?.[1] ?? "league"
  );
};
/**
 * The one emoji for each control, keyed by its custom id's action (the first two segments); the rest of the id
 * can pick the specific hollow. Every emoji depicts the thing or state the control is about and means one thing.
 * Controls with no such emoji (generic navigation, Back, Previous, Next, settings sections) get none, and no
 * emoji is ever read from a label.
 */
export const ACTION_EMOJI: Record<string, ActionEmoji> = {
  "tm:game": teamAction(1),
  "tm:alert": teamAction(1),
  "tm:rules": teamAction(1),
  "tm:offer": teamAction(1),
  "tm:me": teamAction(1),
  // A DM subject may contain colons, so its action is the last segment.
  "tm:dm": (rest) => {
    const emoji = TEAM_ACTION[rest.at(-1) ?? ""];
    return typeof emoji === "function" ? emoji([]) : emoji;
  },
  // One saves a time and the other opens the list: their words say which.
  "sp:go": () => undefined,
  "sp:goal": () => undefined,
  "sp:off": () => undefined,
  "sp:going": () => undefined,
  // The day and session selects carry no emoji of their own.
  "sp:going-day": () => undefined,
  "sp:going-pick": () => undefined,
  "sp:dropin": () => undefined,
  "sp:dropin-day": () => undefined,
  "sp:dropin-pick": () => undefined,
  "sp:dropin-goalie": () => undefined,
  "sharpen:reserve": "reserved",
  "sharpen:new": "calendar",
  "sharpen:view": "calendar",
  "sharpen:manage": "calendar",
  "sharpen:upcoming": "calendar",
  "sharpen:cancel": "cancel",
  "sharpen:close": "cancel",
  "sharpen:finish-cancel": "cancel",
  "sharpen:confirm-close": "cancel",
  "hollows:withdraw": "cancel",
  "sharpen:confirm-hollow": "reserved",
  "sharpen:revise-hollow": "back",
  "sharpen:change": "hollow_change",
  "sharpen:finish-confirm": () => undefined,
  "sharpen:finish-back": "back",
  "sharpen:undo": "undo",
  "sharpen:unskip": "undo",
  "sharpen:unadd": "undo",
  "sharpen:unring": "undo",
  "sharpen:walkin": () => undefined,
  "sharpen:confirm-drop": "cancel",
  "hollows:usage": () => undefined,
  "hollows:replace": () => undefined,
  "hollows:replace-confirm": () => undefined,
  "hollows:unlog": "undo",
  "hollows:ring-back": "back",
  "hollows:remaining": "cycles",
  "hollows:ring": ([id]) => ring(id),
  "hollows:browse": "radius_ring",
  "hollows:catalog": ([kind]) => (kind === "common" ? undefined : ring(kind)),
  "hollows:request": "request",
  "hollows:mine": "request",
  "hollows:requests": "request",
  "profile:view": "activity",
  "profile:edit": "register",
  "profile:history": "history",
  "profile:activity": "activity",
  "sharpen:stats": ([tab]) => (tab === "overview" ? "stats" : undefined),
};
export function actionEmoji(customId: string): EmojiName | undefined {
  const [scope, action, ...rest] = customId.split(":");
  const emoji = ACTION_EMOJI[`${scope}:${action}`];
  return typeof emoji === "function" ? emoji(rest) : emoji;
}

// A button that opens the same panel as another control with a different meaning ("I'm on it", "Keep cancelled" open
// Manage game) carries no emoji: its id is the action map's key, and one emoji means one thing.
const NO_EMOJI = new WeakSet<object>();
export const withoutEmoji = <T extends object>(button: T): T => {
  NO_EMOJI.add(button);
  return button;
};

// A message whose rows must stay in the order they were written (tabs first, a button under its select, a fixed answer order).
const KEEP_ORDER = new WeakSet<object>();
export const keepOrder = (rows: MessageRows): MessageRows => {
  KEEP_ORDER.add(rows);
  return rows;
};

type Button = Extract<MessageRows[number]["components"][number], { type: 2 }>;
const navigation =
  /^(?:View |Browse |Manage |My |History$|Previous$|Next$|Go back$|Back$|Common$|Other |Overview$|By |Access$|Ranks$|Booking$|Announcements$|Ring defaults$|Teams$|Statistics$|Hollow requests$)/i;
const paging = /^(?:Previous|Next)$/;
const destructive =
  /^(?:Cancel session|Cancel reservation|Cancel Walk-in|Confirm cancellation|Confirm new ring)$/i;

export function messageRows(rows: MessageRows): MessageRows {
  const keep = KEEP_ORDER.has(rows);
  const ordered: MessageRows = [];
  const selectors: MessageRows = [];
  const internal: MessageRows = [];
  const links: Button[] = [];
  for (const row of rows) {
    if (!row.components.every((c) => c.type === 2)) {
      (keep ? ordered : selectors).push(row);
      continue;
    }
    const buttons: Button[] = [];
    for (const component of row.components) {
      if (component.type !== 2) continue;
      let button: Button = component;
      const id = "custom_id" in button ? button.custom_id : "";
      if (id === "sharpen:activity")
        button = {
          type: 2,
          style: 5,
          label: "Open dashboard",
          url: webUrl("/dashboard"),
          emoji: componentEmoji("dashboard"),
        };
      else if ("custom_id" in button && id === "profile:activity")
        button = { ...button, label: "My profile" };
      const label = "label" in button ? (button.label ?? "") : "";
      if ("custom_id" in button) {
        if (destructive.test(label)) button = { ...button, style: 4 };
        else if (navigation.test(label)) button = { ...button, style: 2 };
      }
      if ("custom_id" in button) {
        const { emoji: _, ...plain } = button;
        // Page buttons reuse their view's id, and paging is plain navigation.
        const icon =
          paging.test(label) || NO_EMOJI.has(component)
            ? undefined
            : actionEmoji(id);
        const emoji = icon && componentEmoji(icon);
        button = emoji ? { ...plain, emoji } : plain;
      } else if (button.style === 5) {
        const emoji = componentEmoji(linkEmoji(button.url ?? ""));
        const { emoji: _, ...plain } = button;
        button = emoji ? { ...plain, emoji } : plain;
      }
      if (button.style === 5 || id === "profile:activity") links.push(button);
      else buttons.push(button);
    }
    if (buttons.length)
      (keep ? ordered : internal).push({
        type: 1,
        components: keep
          ? buttons
          : buttons.toSorted(
              (a, b) => Number(b.style === 1) - Number(a.style === 1),
            ),
      });
  }
  const primary = (row: MessageRows[number]) =>
    row.components.some((c) => c.type === 2 && c.style === 1);
  const result = [
    ...ordered,
    ...selectors,
    ...internal.toSorted((a, b) => Number(primary(b)) - Number(primary(a))),
  ];
  for (let offset = 0; offset < links.length; offset += 5)
    result.push({ type: 1, components: links.slice(offset, offset + 5) });
  return result;
}

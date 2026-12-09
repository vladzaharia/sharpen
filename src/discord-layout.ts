import {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from "@discordjs/builders";
import { componentEmoji, type EmojiName } from "./emojis";
import { CANONICAL_ORIGIN } from "./origin";
import { type Message, type MessageRows, noMentions } from "./protocol";

export const COMPONENTS_V2 = 1 << 15;
export const escapeMarkdown = (value: string) =>
  value.replace(/[\\`*_~|<>[\]()#]/g, "\\$&");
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
export const webUrl = (path: string, guildId = web.guildId) =>
  `${web.origin}${path}${guildId ? `?guild=${guildId}` : ""}`;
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
    if (length + line.length > 3800) break;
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
  return {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  };
}

const ring = (id = ""): EmojiName =>
  id.startsWith("fire") ? "fire_ring" : "radius_ring";
/**
 * The one emoji for each control, keyed by its custom id's action (the first two segments); the rest of the id
 * can pick the specific hollow. Every emoji depicts the thing or state the control is about and means one thing.
 * Controls with no such emoji (generic navigation, Back, Previous, Next, settings sections) get none, and no
 * emoji is ever read from a label.
 */
export const ACTION_EMOJI: Record<
  string,
  EmojiName | ((rest: string[]) => EmojiName | undefined)
> = {
  "sharpen:reserve": "reserved",
  "sharpen:new": "calendar",
  "sharpen:view": "calendar",
  "sharpen:manage": "calendar",
  "sharpen:upcoming": "calendar",
  "sharpen:cancel": "cancel",
  "sharpen:close": "cancel",
  "sharpen:confirm-close": "cancel",
  "hollows:withdraw": "cancel",
  "sharpen:confirm-hollow": "reserved",
  "sharpen:finish-confirm": "complete",
  "hollows:usage": "blade",
  "hollows:replace": "cycles",
  "hollows:replace-confirm": "cycles",
  "hollows:remaining": "cycles",
  "hollows:ring": ([id]) => ring(id),
  "hollows:catalog": ([kind]) => (kind === "common" ? undefined : ring(kind)),
  "hollows:request": "request",
  "hollows:mine": "request",
  "hollows:requests": "request",
  "profile:view": "people",
  "profile:edit": "register",
  "profile:history": "history",
  "profile:activity": "activity",
  "teams:list": "team",
  "teams:new": "team",
  "sharpen:stats": ([tab]) => (tab === "overview" ? "stats" : undefined),
  "sharpen:settings": ([section]) =>
    section === "access" ? "privacy" : undefined,
  "sharpen:equipment": ([page]) => (page === undefined ? "pool" : undefined),
};
export function actionEmoji(customId: string): EmojiName | undefined {
  const [scope, action, ...rest] = customId.split(":");
  const emoji = ACTION_EMOJI[`${scope}:${action}`];
  return typeof emoji === "function" ? emoji(rest) : emoji;
}

type Button = Extract<MessageRows[number]["components"][number], { type: 2 }>;
const navigation =
  /^(?:View |Browse |Manage |My |History$|Previous$|Next$|Go back$|Back$|Common$|Other |Overview$|By |Access$|Team roles$|Booking$|Announcements$|Ring defaults$|Equipment pool$|Teams$|Statistics$|Hollow requests$)/i;
const paging = /^(?:Previous|Next)$/;
const destructive =
  /^(?:Cancel session|Cancel reservation|Confirm cancellation|Confirm new ring)$/i;

export function messageRows(rows: MessageRows): MessageRows {
  const selectors: MessageRows = [];
  const internal: MessageRows = [];
  const links: Button[] = [];
  for (const row of rows) {
    if (!row.components.every((c) => c.type === 2)) {
      selectors.push(row);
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
        button = { ...button, label: "Open profile" };
      const label = "label" in button ? (button.label ?? "") : "";
      if ("custom_id" in button) {
        if (destructive.test(label)) button = { ...button, style: 4 };
        else if (navigation.test(label)) button = { ...button, style: 2 };
      }
      if ("custom_id" in button) {
        const { emoji: _, ...plain } = button;
        // Page buttons reuse their view's id, and paging is plain navigation.
        const icon = paging.test(label) ? undefined : actionEmoji(id);
        button = icon ? { ...plain, emoji: componentEmoji(icon) } : plain;
      }
      if (button.style === 5 || id === "profile:activity") links.push(button);
      else buttons.push(button);
    }
    if (buttons.length)
      internal.push({
        type: 1,
        components: buttons.toSorted(
          (a, b) => Number(b.style === 1) - Number(a.style === 1),
        ),
      });
  }
  const primary = (row: MessageRows[number]) =>
    row.components.some((c) => c.type === 2 && c.style === 1);
  const result = [
    ...selectors,
    ...internal.toSorted((a, b) => Number(primary(b)) - Number(primary(a))),
  ];
  for (let offset = 0; offset < links.length; offset += 5)
    result.push({ type: 1, components: links.slice(offset, offset + 5) });
  return result;
}

import {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from "@discordjs/builders";
import { componentEmoji, type EmojiName, textEmoji } from "./emojis";
import { type Message, type MessageRows, noMentions } from "./protocol";

export const COMPONENTS_V2 = 1 << 15;
export const escapeMarkdown = (value: string) =>
  value.replace(/[\\`*_~|<>[\]()#]/g, "\\$&");
let web = { origin: "https://sharpen.vlad.gg", guildId: "" };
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
function titleEmoji(title: string): EmojiName {
  if (/pool/i.test(title)) return "pool";
  if (/not sharpened|skipped/i.test(title)) return "skipped";
  if (/unable|denied|expired|unavailable/i.test(title)) return "denied";
  if (/cancel|withdraw/i.test(title)) return "cancel";
  if (/complet|confirmed|saved|updated/i.test(title)) return "complete";
  if (/request/i.test(title)) return "request";
  if (/statistics|usage by|sharpenings recorded/i.test(title)) return "stats";
  if (/settings|manage/i.test(title)) return "settings";
  if (/ring|hollow/i.test(title)) return "radius_ring";
  if (/scheduled|upcoming|session/i.test(title)) return "calendar";
  if (/reserv|slot/i.test(title)) return "reserved";
  return "sharpen";
}

export function richMessage(
  title: string,
  lines: string[],
  rows: MessageRows = [],
  images: MessageImage[] = [],
  color = 0x28a07c,
  dm = false,
): Message {
  if (!/^<(?:a)?:/.test(title))
    title = `${textEmoji(titleEmoji(title))} ${title}`;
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
    `## ${title}\n${visible.join("\n") || "None yet."}`,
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
  for (const row of messageRows(rows, dm))
    container.addActionRowComponents(row);
  return {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  };
}

const buttonIcons: Record<string, EmojiName> = {
  "Manage Session": "settings",
  "Create Session": "calendar",
  "View Sessions": "calendar",
  "Cancel Session": "cancel",
  "Cancel Reservation": "cancel",
  "Keep Session": "reserved",
  "Complete Sharpening": "complete",
  "Request a Hollow": "request",
  "My Requests": "request",
  "Browse Hollows": "radius_ring",
  "Available Hollows": "radius_ring",
  "By Hollow": "radius_ring",
  Overview: "dashboard",
  "By Member": "people",
  Access: "privacy",
  Booking: "reserved",
  Announcements: "calendar",
  "Ring Defaults": "settings",
  Previous: "back",
  Next: "next",
  "Replace Ring": "ring_low",
  "Log Sharpening": "blade",
  "View Ring": "radius_ring",
  "Set Remaining": "cycles",
  "Open Panel": "dashboard",
  "Open Channel": "calendar",
  "Confirm Sharpening": "complete",
  "Launch Dashboard": "activity",
  "Open Dashboard": "dashboard",
  "Open Profile": "activity",
  "Edit Profile": "register",
  Register: "register",
  History: "history",
  "My Profile": "people",
  "Choose Hollow": "radius_ring",
  "Manage Rings": "radius_ring",
  "Hollow Requests": "request",
  Teams: "team",
  Statistics: "stats",
  "Add Team": "request",
  "Manage Teams": "team",
  "Confirm New Ring": "ring_low",
  "Confirm Reservation": "complete",
  "Confirm Cancellation": "cancel",
  "Confirm 10 Passes": "complete",
  "Reserve Again": "reserved",
  "Withdraw Request": "cancel",
  "Go Back": "back",
  Cancel: "back",
  Enable: "complete",
  Disable: "denied",
};

type Button = Extract<MessageRows[number]["components"][number], { type: 2 }>;
const navigation =
  /^(?:View |Browse |Manage |My |History$|Previous$|Next$|Go Back$|Back$|Common$|Other |Overview$|By |Access$|Booking$|Announcements$|Ring Defaults$|Equipment Pool$|Teams$|Statistics$|Hollow Requests$)/;
const destructive =
  /^(?:Cancel Session|Cancel Reservation|Confirm Cancellation|Confirm New Ring)$/;

export function messageRows(rows: MessageRows, dm = false): MessageRows {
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
          label: "Open Dashboard",
          url: webUrl("/dashboard"),
        };
      else if ("custom_id" in button && id === "profile:activity")
        button = {
          ...button,
          label: "Open Profile",
          emoji: componentEmoji("activity"),
        };
      const label = "label" in button ? (button.label ?? "") : "";
      const icon =
        buttonIcons[label] ??
        (id.startsWith("teams:")
          ? "team"
          : id.startsWith("profile:")
            ? "people"
            : id.startsWith("hollows:")
              ? "radius_ring"
              : titleEmoji(label));
      if ("label" in button)
        button = { ...button, emoji: button.emoji ?? componentEmoji(icon) };
      if (button.style === 5 || id === "profile:activity") links.push(button);
      else {
        if ("custom_id" in button) {
          if (destructive.test(label)) button = { ...button, style: 4 };
          else if (navigation.test(label)) button = { ...button, style: 2 };
        }
        buttons.push(button);
      }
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
  if (
    !dm &&
    !links.some(
      (button) =>
        "custom_id" in button && button.custom_id === "profile:activity",
    )
  )
    links.unshift({
      type: 2,
      style: 2,
      label: "Open Profile",
      custom_id: "profile:activity",
      emoji: componentEmoji("activity"),
    });
  for (let offset = 0; offset < links.length; offset += 5)
    result.push({ type: 1, components: links.slice(offset, offset + 5) });
  return result;
}

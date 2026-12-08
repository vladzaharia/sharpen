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
  };
  for (const row of rows)
    container.addActionRowComponents({
      ...row,
      components: row.components.map((component) => {
        if (component.type !== 2 || !("label" in component) || component.emoji)
          return component;
        const key = buttonIcons[component.label ?? ""];
        return key ? { ...component, emoji: componentEmoji(key) } : component;
      }),
    });
  return {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  };
}

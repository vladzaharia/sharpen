import type {
  APIComponentInContainer,
  APIContainerComponent,
} from "discord-api-types/v10";
import { dayAndTime } from "../../src/core/game-clock";
import emoji from "../../src/discord-emoji-ids.json" with { type: "json" };
import hollowImages from "../../src/hollow-images.json" with { type: "json" };
import type { Message } from "../../src/protocol";

// Store only what a reader sees. Message IDs, callback values, signed links,
// mentions and real Discord attachment URLs must never reach the Guide.
const icons = new Map<string, string>(
  Object.entries(emoji.emojis).map(([key, value]) => [value.id, key]),
);
const hollows = new Map(
  Object.entries(hollowImages).map(([id, url]) => [url, id]),
);
function icon(id: string) {
  const key = icons.get(id);
  if (!key) throw new Error("Missing example emoji");
  return `{{e:${key}}}`;
}
const at = (seconds: string, format: string) => {
  const date = new Date(Number(seconds) * 1000);
  const local = (options: Intl.DateTimeFormatOptions) =>
    date
      .toLocaleString("en-US", {
        ...options,
        timeZone: "America/Los_Angeles",
      })
      .replace(/\s+/g, " ");
  const day = local({ month: "short", day: "numeric" });
  const time = local({ hour: "numeric", minute: "2-digit" });
  switch (format) {
    case "t":
    case "T":
      return time;
    case "d":
    case "D":
      return day;
    case "F":
      return local({
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    default:
      return `${day}, ${time}`;
  }
};

export function guideMessage(
  message: Message | null,
  now: number,
  users: Record<string, string> = {},
) {
  if (!message) throw new Error("A guide message needs content");
  const format = (s: string) =>
    s
      .replace(/<a?:\w+:(\d+)>/g, (_, id) => icon(id))
      .replace(/<t:(\d+)(?::([A-Za-z]))?>/g, (_, seconds, type) => {
        if (type !== "R") return at(seconds, type);
        const diff = Number(seconds) - now;
        const unit =
          Math.abs(diff) >= 86400
            ? "day"
            : Math.abs(diff) >= 3600
              ? "hour"
              : "minute";
        return new Intl.RelativeTimeFormat("en-US").format(
          Math.round(
            diff / (unit === "day" ? 86400 : unit === "hour" ? 3600 : 60),
          ),
          unit,
        );
      })
      .replace(/<@(?:!|&)?(\d+)>/g, (_, id) => {
        if (!users[id]) throw new Error("Name the example member");
        return `@${users[id]}`;
      })
      .replace(/<#(\d+)>/g, (_, id) => {
        if (!users[id]) throw new Error("Name the example channel");
        return `#${users[id]}`;
      })
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1")
      .replace(/\\([!_*.()-])/g, "$1");
  const lines: string[] = [];
  const rows: { label: string; style: number; disabled?: boolean }[][] = [];
  let hollow: string | undefined;
  let accent: number | undefined;
  type Part = APIContainerComponent | APIComponentInContainer;
  const read = (part: Part) => {
    switch (part.type) {
      case 17:
        accent = part.accent_color ?? undefined;
        break;
      case 10:
        lines.push(
          ...format(part.content ?? "")
            .split("\n")
            .filter(Boolean),
        );
        return;
      case 1:
        rows.push(
          (part.components ?? []).map((control) => {
            const label =
              "label" in control
                ? control.label
                : "placeholder" in control
                  ? control.placeholder
                  : undefined;
            const id = "emoji" in control ? control.emoji?.id : undefined;
            if (!label) throw new Error("Name the example control");
            return {
              label: (id ? `${icon(id)} ` : "") + format(label),
              style: control.type === 2 ? control.style : 0,
              ...("disabled" in control && control.disabled
                ? { disabled: true }
                : {}),
            };
          }),
        );
        return;
      case 9:
        if (part.accessory.type === 11)
          hollow = hollows.get(part.accessory.media.url);
        break;
      case 12:
      case 14:
        return;
      default:
        throw new Error(`Unexpected Discord component in Guide: ${part.type}`);
    }
    part.components.forEach(read);
  };
  for (const part of message.components ?? []) read(part);
  if (!lines.length || !rows.length)
    throw new Error("Missing message or controls");
  const result = {
    accent,
    ...(hollow ? { hollow } : {}),
    sent: dayAndTime(now, null),
    lines,
    rows,
  };
  if (/https?:|<[@#]|\d{10,}|custom_id/.test(JSON.stringify(result)))
    throw new Error("Remove identifiers from the example");
  return result;
}

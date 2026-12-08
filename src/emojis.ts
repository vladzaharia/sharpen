import registered from "./discord-emoji-ids.json" with { type: "json" };

const fallback = {
  register: "📝",
  team: "🛡️",
  history: "🕒",
  scan: "📷",
  label: "🏷️",
  left_skate: "⛸️",
  right_skate: "⛸️",
  warning: "⚠️",
  sharpen: "⛸️",
  blade: "⛸️",
  radius: "⛸️",
  fire: "🔥",
  reserved: "📅",
  complete: "✅",
  request: "➕",
  ring_low: "⚠️",
  dashboard: "📊",
  settings: "⚙️",
  calendar: "📅",
  people: "👥",
  stats: "📊",
  privacy: "🔒",
  cancel: "✖️",
  back: "⬅️",
  next: "➡️",
  denied: "⛔",
  waitlist: "⏱️",
  help: "❔",
  pool: "🔗",
  servers: "🖥️",
  radius_ring: "⛸️",
  fire_ring: "🔥",
  cycles: "🔄",
  skipped: "⏭️",
  activity: "🖥️",
  hollow_change: "↔️",
};
export type EmojiName =
  | keyof typeof fallback
  | `hollow_${string}`
  | `number_${string}`;
const emojis = registered.emojis as Record<
  string,
  { id: string; name: string; animated?: boolean }
>;
export function componentEmoji(key: EmojiName) {
  const emoji = emojis[key];
  return emoji
    ? { id: emoji.id, name: emoji.name, animated: emoji.animated ?? false }
    : { name: fallback[key as keyof typeof fallback] ?? "⛸️" };
}
export function textEmoji(key: EmojiName) {
  const emoji = emojis[key];
  return emoji
    ? `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`
    : (fallback[key as keyof typeof fallback] ?? "⛸️");
}

export function hollowSizeEmoji(id: string) {
  return componentEmoji(
    `hollow_${id.replace(/^(radius|fire)-/, "").replaceAll("-", "_")}`,
  );
}
export function textHollowEmoji(id: string) {
  const ring = textEmoji(id.startsWith("fire-") ? "fire_ring" : "radius_ring");
  const size = textEmoji(
    `hollow_${id.replace(/^(radius|fire)-/, "").replaceAll("-", "_")}`,
  );
  return `${ring} ${size}`;
}

export const hollowTextEmoji = textHollowEmoji;
export function numberEmoji(number: string) {
  return Array.from(number, (digit) => {
    const emoji = emojis[`number_${digit}`];
    return emoji ? `<:${emoji.name}:${emoji.id}>` : digit;
  }).join("");
}

import registered from "../src/discord-emoji-ids.json" with { type: "json" };
import { actionEmoji, linkEmoji } from "../src/discord-layout";
import {
  componentEmoji,
  EMOJI_FAMILY_MEANING,
  EMOJI_MEANING,
} from "../src/emojis";

type Node = Record<string, unknown> & { type?: number };

const CUSTOM_EMOJI = /<a?:\w+:\d+>/g;
const GLYPHS = /[\p{Extended_Pictographic}▰▱━●─≈]/u;
/** Words that keep a capital inside a label: proper nouns and the two roles. */
const PROPER = new Set([
  "Captain",
  "Captains",
  "Alternate",
  "Alternates",
  "Sharpen",
  "Discord",
  "Stick",
  "Puck",
  "FIRE",
  "PM",
  "AM",
  "I",
  "I'm",
  "I’m",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
  "C",
  "W",
  "D",
  "G",
  "S",
  "Pacific",
  // Module names.
  "Sharpening",
  "Team",
  // Position and answer terms defined in src/copy.ts and the answer buttons.
  "Center",
  "Wing",
  "In",
  "Out",
  "Maybe",
]);
/** Values a test supplies as data: names of people, teams, rinks and servers. */
const DATA = [
  /#\d+ [^·]*/g,
  /Blue Team|First team|Large Ice|Small Ice|Rink \d|Player/g,
];
/** A label in Title Case: a later word that starts with a capital and has a lowercase letter, not a proper noun. */
export function titleCase(label: string): boolean {
  const words = DATA.reduce((text, data) => text.replace(data, " "), label)
    .replace(CUSTOM_EMOJI, " ")
    .split(/[\s·/(),:]+/)
    .filter(Boolean);
  return words
    .slice(1)
    .some((word) => /^[A-Z][a-z']/.test(word) && !PROPER.has(word));
}

function texts(node: unknown, out: string[]) {
  if (!node || typeof node !== "object") return;
  const part = node as Node & { components?: unknown[]; accessory?: unknown };
  if (part.type === 10) out.push(String(part.content ?? ""));
  for (const child of part.components ?? []) texts(child, out);
  texts(part.accessory, out);
}

function controls(node: unknown, out: Node[]) {
  if (!node || typeof node !== "object") return;
  const part = node as Node & { components?: unknown[]; accessory?: unknown };
  if (part.type === 2 || (part.type && part.type >= 3 && part.type <= 8))
    out.push(part);
  for (const child of part.components ?? []) controls(child, out);
  controls(part.accessory, out);
}

const KEY_OF_ID = new Map(
  Object.entries(registered.emojis).map(([key, emoji]) => [emoji.id, key]),
);
/** The table name of a rendered custom emoji, or undefined when it is not in the table. */
export function tableName(id: string): string | undefined {
  const key = KEY_OF_ID.get(id);
  if (key === undefined) return undefined;
  return key in EMOJI_MEANING ||
    Object.keys(EMOJI_FAMILY_MEANING).some((prefix) => key.startsWith(prefix))
    ? key
    : undefined;
}
/**
 * Wording that each checkable emoji may sit beside (`line` is the text of its own line, without emojis).
 * The meanings are in EMOJI_MEANING; a rule here is the part of one that a line of words can show.
 */
const BESIDE: Record<string, (line: string, message: string) => boolean> = {
  // Attention and action: never beside the words of another meaning.
  warning: (line) =>
    !/\b(?:draft|lineup (?:out|published|updated)|cancel(?:led)?|moved|same day|not available|unavailable)\b/i.test(
      line,
    ),
  lineup_draft: (line) => /\bdraft\b/i.test(line),
  lineup_published: (line) =>
    /\blineup\b/i.test(line) &&
    !/\b(?:draft|not out|not placed|not set)\b/i.test(line),
  // A heading with the emoji carries the status the message states in its own words.
  cancel: (line, message) =>
    /\b(?:cancel(?:led)?|withdr\w+|clos\w+)\b/i.test(line) ||
    /\b(?:cancel(?:led)?|withdr\w+|clos\w+)\b/i.test(message),
};
/** What a button's label must say beside each checkable emoji. */
const BUTTON_WORDS: Record<string, RegExp> = {
  cancel: /\b(?:cancel|withdraw|close)\b/i,
  game_manage: /^(?:Manage game|Game)$/,
};

const sameEmoji = (
  a: { id?: string } | undefined,
  b: { id?: string } | undefined,
) => (a?.id ?? "") === (b?.id ?? "");

/** The rules every Discord message follows. Returns what this message breaks. */
export function messageViolations(message: unknown): string[] {
  const found: string[] = [];
  const root = message as { components?: unknown[]; flags?: number };
  const lines: string[] = [];
  const buttons: Node[] = [];
  for (const component of root.components ?? []) {
    texts(component, lines);
    controls(component, buttons);
  }
  if (buttons.length === 0)
    found.push(`no control: ${lines[0]?.split("\n")[0] ?? ""}`);
  for (const line of lines.flatMap((text) => text.split("\n"))) {
    if (GLYPHS.test(line)) found.push(`unicode glyph: ${line}`);
    // Each emoji sits beside the words that follow it, up to the next emoji.
    const parts = line.split(/(<a?:\w+:\d+>)/);
    for (let at = 1; at < parts.length; at += 2) {
      const whole = parts[at] ?? "";
      const key = tableName(/:(\d+)>/.exec(whole)?.[1] ?? "");
      if (key === undefined) {
        found.push(`emoji not in the table: ${whole} in ${line}`);
        continue;
      }
      if (BESIDE[key] && !BESIDE[key](parts[at + 1] ?? "", lines.join("\n")))
        found.push(`${key} beside wording of another meaning: ${line}`);
    }
    const rest = line.replace(CUSTOM_EMOJI, "").replace(/^[#\-\s]+/, "");
    if (line !== rest && /^(?:[\d\s·#:/,.-]|<t:\d+:\w>)*$/.test(rest))
      found.push(`emoji with a bare value: ${line}`);
  }
  for (const control of buttons) {
    const label = String(control.label ?? "");
    if (control.type === 2 && titleCase(label))
      found.push(`title case button: ${label}`);
    if (control.type === 3)
      for (const option of (control.options as Node[] | undefined) ?? [])
        if (titleCase(String(option.label ?? "")))
          found.push(`title case option: ${String(option.label)}`);
    if (control.type !== 2) continue;
    const emoji = control.emoji as { id?: string } | undefined;
    if (typeof control.custom_id === "string") {
      const icon = /^(?:Previous|Next)$/.test(label)
        ? undefined
        : actionEmoji(control.custom_id);
      // A button may carry less than the map gives (a control that shares an id with another meaning), never more.
      if (emoji && !sameEmoji(emoji, icon && componentEmoji(icon)))
        found.push(`emoji not from the action map: ${control.custom_id}`);
      const key = emoji?.id ? tableName(emoji.id) : undefined;
      const words = key ? BUTTON_WORDS[key] : undefined;
      if (words && !words.test(label))
        found.push(`${key} on a button of another meaning: ${label}`);
      if (/^Cancel\b/i.test(label) && key !== "cancel")
        found.push(`cancel button without the cancel emoji: ${label}`);
    } else if (typeof control.url === "string") {
      if (!sameEmoji(emoji, componentEmoji(linkEmoji(control.url))))
        found.push(`emoji not from the link map: ${label}`);
    }
  }
  return found;
}

/** A message payload is any JSON with Components V2 and a container. */
export function messagesIn(value: unknown, out: unknown[] = []) {
  if (!value || typeof value !== "object") return out;
  const part = value as { flags?: number; components?: Node[]; data?: unknown };
  if (
    typeof part.flags === "number" &&
    part.flags & 32768 &&
    Array.isArray(part.components)
  )
    out.push(part);
  else if (part.data) messagesIn(part.data, out);
  else if (Array.isArray(value))
    for (const item of value) messagesIn(item, out);
  return out;
}

import registered from "./discord-emoji-ids.json" with { type: "json" };
import { hollowLabel } from "./hollows";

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
  answer_in: "🟢",
  answer_maybe: "🟡",
  answer_out: "🔴",
  answer_none: "⚪",
  answer_late: "⏰",
  answer_early: "🚪",
  roll_here: "📍",
  roll_late: "🕒",
  roll_noshow: "🚫",
  roll_excused: "📌",
  roll_unmarked: "❔",
  pos_c: "🎯",
  pos_c_alt: "🎯",
  pos_w: "↔️",
  pos_w_alt: "↔️",
  pos_d: "🛡️",
  pos_d_alt: "🛡️",
  pos_g: "🥅",
  pos_g_alt: "🥅",
  pos_s: "🏒",
  pos_any: "🔲",
  positions: "🔢",
  rank_c: "🅒",
  rank_a: "🅐",
  result_win: "🏆",
  result_loss: "❌",
  result_tie: "🤝",
  result_otw: "⏱️",
  result_otl: "⌛",
  line_1: "1️⃣",
  line_2: "2️⃣",
  line_3: "3️⃣",
  line_4: "4️⃣",
  pair_1: "🔹",
  pair_2: "🔷",
  pair_3: "🔶",
  jersey_dark: "🌑",
  jersey_light: "🌕",
  link_linked: "🔗",
  link_suggested: "🔎",
  link_conflict: "⚔️",
  link_unlinked: "📎",
  game: "🏒",
  game_manage: "📋",
  game_day: "📣",
  game_live: "🔴",
  game_final: "🏁",
  game_forfeit: "🏳️",
  game_cancelled: "🗓️",
  game_moved: "📆",
  game_home: "🏠",
  game_away: "🚌",
  rink: "🏟️",
  locker: "🚪",
  lineup_draft: "📝",
  lineup_published: "📢",
  lineup_rebuild: "🔁",
  goalie_start: "🧤",
  roster_spare: "🪑",
  roster_sub: "🔀",
  roster_short: "➖",
  roster_full: "☑️",
  roster_scratch: "🚷",
  mvp: "⭐",
  stat_goal: "🚨",
  stat_assist: "🤲",
  stat_penalty: "📯",
  stat_save: "🧱",
  stat_shutout: "🔒",
  sync: "🔃",
  sync_failed: "💔",
  reminder: "🔔",
  reminder_off: "🔕",
  quiet: "🌙",
  dm_blocked: "📪",
  note: "💬",
  rules: "📖",
  appeal: "⚖️",
  pen_minor: "🟦",
  pen_double: "🟪",
  pen_bench: "🪑",
  pen_shot: "🎲",
  pen_major: "🟧",
  pen_misconduct: "🟨",
  pen_game: "🟥",
  pen_match: "⛔",
  pen_unknown: "❓",
  ejected: "🚷",
  susp_active: "🚫",
  susp_likely: "⚠️",
  susp_served: "✔️",
  league: "🏅",
  league_decides: "⚖️",
  elig_roster: "📇",
  elig_approved: "🆗",
  elig_restricted: "🛑",
  elig_playoff: "🏆",
  elig_division: "🪜",
};
// Letter glyphs read as their letter in text when no emoji is registered; anything else uses its Unicode fallback.
const textFallback: Record<string, string> = {
  pos_c: "C",
  pos_s: "S",
  result_win: "W",
  line_1: "L1",
  line_2: "L2",
  line_3: "L3",
  line_4: "L4",
  pair_1: "D1",
  rank_c: "C",
  pen_minor: "Min",
  pen_double: "2×Min",
  pen_major: "Maj",
  pen_misconduct: "Mis",
  pen_game: "GM",
  pen_match: "Match",
  pen_bench: "Bench",
  pen_shot: "PS",
};
export type EmojiName =
  | keyof typeof fallback
  | `hollow_${string}`
  | `number_${string}`
  | `pos_${string}`
  | `line_${number}`
  | `pair_${number}`
  | `result_${string}`
  | `rank_${string}`
  | `pen_${string}`
  | `susp_${string}`
  | `elig_${string}`;
const emojis = registered.emojis as Record<
  string,
  { id: string; name: string; animated?: boolean }
>;
// Jersey 7 is `number_07` and reads 7; jersey 00 reads 00.
const jerseyText = (digits: string) =>
  digits === "00" ? digits : String(Number(digits));
export function componentEmoji(key: EmojiName) {
  const emoji = emojis[key];
  return emoji?.id
    ? { id: emoji.id, name: emoji.name, animated: emoji.animated ?? false }
    : { name: fallback[key as keyof typeof fallback] ?? "⛸️" };
}
export function textEmoji(key: EmojiName) {
  const emoji = emojis[key];
  return emoji?.id
    ? `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`
    : (textFallback[key] ??
        (/^number_\d+$/.test(key) ? jerseyText(key.slice(7)) : undefined) ??
        fallback[key as keyof typeof fallback] ??
        "⛸️");
}

export function hollowRingEmoji(id: string) {
  return componentEmoji(id.startsWith("fire-") ? "fire_ring" : "radius_ring");
}
export function textHollowEmoji(id: string) {
  const ring = textEmoji(id.startsWith("fire-") ? "fire_ring" : "radius_ring");
  const size = textEmoji(
    `hollow_${id.replace(/^(radius|fire)-/, "").replaceAll("-", "_")}`,
  );
  return `${ring} ${size}`;
}
/** A hollow's emojis with its size in words: the emoji pair alone does not carry the size on every theme. */
export const hollowSize = (id: string) => hollowLabel(id).replace('"', "″");
export function hollowWords(id: string) {
  return `${textHollowEmoji(id)} ${hollowSize(id)}`;
}

export const hollowTextEmoji = textHollowEmoji;
export function numberEmoji(number: string) {
  return Array.from(number, (digit) => {
    const emoji = emojis[`number_${digit}`];
    return emoji ? `<:${emoji.name}:${emoji.id}>` : digit;
  }).join("");
}

const position = /^(?:c|w|d|g)$/;
export const positionEmoji = (position_: string, lower = false): EmojiName => {
  const key = position_.toLowerCase();
  return key === "s" || key === "any"
    ? `pos_${key}`
    : position.test(key)
      ? `pos_${key}${lower ? "_alt" : ""}`
      : "pos_any";
};
export const lineEmoji = (line: number): EmojiName => `line_${line}`;
export const pairEmoji = (pair: number): EmojiName => `pair_${pair}`;
export const answerEmoji = (
  answer: "in" | "maybe" | "out" | "none" | "late" | "early",
): EmojiName => `answer_${answer}` as EmojiName;
export const rollEmoji = (
  state: "here" | "late" | "noshow" | "excused" | "unmarked",
): EmojiName => `roll_${state}` as EmojiName;
export const resultEmoji = (
  result: "win" | "loss" | "tie" | "otw" | "otl",
): EmojiName => `result_${result}`;
export const rankEmoji = (rank: "c" | "a"): EmojiName => `rank_${rank}`;

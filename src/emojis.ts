import registered from "./discord-emoji-ids.json" with { type: "json" };
import { hollowSize } from "./hollows";

export { hollowSize };

/**
 * Every registered custom emoji and the one meaning it carries. A message puts an emoji beside words that say
 * this meaning; no two emojis share a meaning. Names are the keys, so an emoji outside the table does not typecheck.
 */
export const EMOJI_MEANING = {
  register: "Edit your profile",
  team: "A team, or the list of teams",
  history: "What changed, and past activity",
  scan: "Scan a label's code",
  label: "A ring label",
  left_skate: "Skate sharpened with the left-hand setting",
  right_skate: "Skate sharpened with the right-hand setting",
  warning: "Something needs the reader's attention and action",
  sharpen: "Sharpen, the app itself",
  sharpening: "The Sharpening module",
  venue: "A venue with more than one rink",
  pool: "A pool shared between servers",
  blade: "Blade work, passes",
  radius: "Radius cut of a blade",
  fire: "Fire cut of a blade",
  reserved: "A reservation, or reserving a slot",
  complete: "Completed work",
  request: "A request",
  ring_low: "A ring is running low on cycles",
  dashboard: "The web dashboard",
  settings: "Settings",
  calendar: "Sessions on the calendar",
  people: "Several people: who answered, members of a team",
  stats: "Statistics",
  privacy: "Access: who may reserve",
  cancel: "Cancel, withdraw or close something, and that it was cancelled",
  back: "Go back",
  next: "Go to the next step",
  denied: "Not allowed or closed",
  waitlist: "Waiting list",
  help: "Help",
  servers: "Discord servers",
  radius_ring: "A radius ring",
  fire_ring: "A fire ring",
  cycles: "A ring's cycles, replacing a ring",
  skipped: "Not sharpened, skipped",
  activity: "Your profile activity",
  hollow_change: "Changing a hollow",
  answer_in: "Answered In, or Going",
  answer_maybe: "Answered Maybe",
  answer_out: "Answered Out",
  answer_none: "No answer yet",
  answer_late: "Arriving late",
  answer_early: "Leaving early",
  roll_here: "Roll call: here, and using the sheet",
  roll_late: "Roll call: late",
  roll_noshow: "Roll call: no-show",
  roll_excused: "Roll call: excused",
  roll_unmarked: "Roll call: not marked",
  pos_c: "Center",
  pos_c_alt: "Center, as a second choice",
  pos_w: "Wing",
  pos_w_alt: "Wing, as a second choice",
  pos_d: "Defense",
  pos_d_alt: "Defense, as a second choice",
  pos_g: "Goalie",
  pos_g_alt: "Goalie, as a second choice",
  pos_s: "Skater, any skating position",
  pos_any: "Any position",
  positions: "Where somebody plays, and moving players",
  rank_c: "Captain",
  rank_a: "Alternate",
  result_win: "A win",
  result_loss: "A loss",
  result_tie: "A tie",
  result_otw: "An overtime win",
  result_otl: "An overtime loss",
  line_1: "First line",
  line_2: "Second line",
  line_3: "Third line",
  line_4: "Fourth line",
  pair_1: "First defense pair",
  pair_2: "Second defense pair",
  pair_3: "Third defense pair",
  jersey_dark: "Dark jersey",
  jersey_light: "Light jersey",
  link_linked: "Linked to a league player",
  link_suggested: "Suggested link",
  link_conflict: "Linked to someone else",
  link_unlinked: "Not linked",
  game: "A game, its date and card",
  game_manage: "Manage a game",
  game_day: "Game day",
  game_live: "Game in progress",
  game_final: "Game finished",
  game_forfeit: "Game forfeited",
  game_cancelled: "Game called off",
  game_moved: "Game moved to another time",
  game_home: "Home game",
  game_away: "Away game",
  rink: "A rink",
  locker: "Locker room, dressing",
  lineup_draft: "The lineup is a draft",
  lineup_published: "The lineup is published",
  lineup_rebuild: "Rebuild the lineup",
  goalie_start: "Starting goalie",
  roster_spare: "A spare on the roster",
  roster_sub: "A sub, finding a sub",
  roster_short: "Roster short of players",
  roster_full: "Roster full, a late out was filled",
  roster_scratch: "Scratched, not playing",
  mvp: "Most valuable player",
  stat_goal: "A goal",
  stat_assist: "An assist",
  stat_penalty: "Penalty minutes",
  stat_save: "A save",
  stat_shutout: "A shutout",
  sync: "Sync the league sheet",
  sync_failed: "League sync failed",
  reminder: "Reminders",
  reminder_off: "Reminders are off",
  quiet: "Quiet hours",
  dm_blocked: "Direct messages are blocked",
  note: "A note",
  rules: "League rules",
  appeal: "An appeal",
  pen_minor: "Minor penalty",
  pen_double: "Double minor penalty",
  pen_bench: "Bench minor penalty",
  pen_shot: "Penalty shot",
  pen_major: "Major penalty",
  pen_misconduct: "Misconduct penalty",
  pen_game: "Game misconduct penalty",
  pen_match: "Match penalty",
  pen_unknown: "Penalty of unknown kind",
  ejected: "Ejected from a game",
  susp_active: "Suspension in force",
  susp_likely: "Suspension likely",
  susp_served: "Suspension served",
  league: "The league, or a league page",
  league_decides: "The league decides",
  elig_roster: "Eligible: on the roster",
  elig_approved: "Eligible: approved",
  elig_restricted: "Eligible with restrictions",
  elig_playoff: "Eligible for the playoffs",
  elig_division: "Eligible in the division",
  duty_beer: "Beer duty",
  duty_pucks: "Pucks duty",
  duty_water: "Water duty",
  duty_snacks: "Snacks duty",
  duty_laundry: "Laundry duty",
  duty_scorekeeper: "Scorekeeper duty",
  clock: "A time, or until when",
  drill: "A drill",
  film: "A film",
  workout: "A workout",
  undo: "Take back what you just did",
  phone: "A phone number",
  hone_plus: "A part of Hone+",
  kept: "What you wrote is still here",
  no_signal: "Discord could not be reached",
} as const;
/** The families named by prefix (hollow sizes, jersey digits); each has one meaning too. */
export const EMOJI_FAMILY_MEANING = {
  hollow_: "A hollow's size",
  number_: "A jersey number or score digit",
} as const;
// Where no emoji is registered, inline text is the plain word or nothing: the words beside an emoji already state
// the fact. A fallback is never a Unicode glyph, and no two keys share one (jersey `#7` and score `7` differ).
const textFallback: Record<string, string> = {
  result_win: "W",
  rank_c: "C",
  rank_a: "A",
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
  | keyof typeof EMOJI_MEANING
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
// Jersey 7 is `number_07` and reads #7; jersey 00 reads #00. A score digit reads as the digit.
const numberText = (key: string) => {
  const digits = /^number_(\d+)$/.exec(key)?.[1];
  if (digits === undefined) return undefined;
  return digits.length === 1
    ? digits
    : `#${digits === "00" ? digits : Number(digits)}`;
};
/** The registered emoji, or none: a button without a registered emoji carries no emoji. */
export function componentEmoji(key: EmojiName) {
  const emoji = emojis[key];
  return emoji?.id
    ? { id: emoji.id, name: emoji.name, animated: emoji.animated ?? false }
    : undefined;
}
export function textEmoji(key: EmojiName) {
  const emoji = emojis[key];
  return emoji?.id
    ? `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`
    : (textFallback[key] ?? numberText(key) ?? "");
}

export function hollowRingEmoji(id: string) {
  return componentEmoji(id.startsWith("fire-") ? "fire_ring" : "radius_ring");
}
export function textHollowEmoji(id: string) {
  const ring = textEmoji(id.startsWith("fire-") ? "fire_ring" : "radius_ring");
  const size = textEmoji(
    `hollow_${id.replace(/^(radius|fire)-/, "").replaceAll("-", "_")}`,
  );
  return [ring, size].filter(Boolean).join(" ");
}
/** A hollow's emojis with its size in words: the emoji pair alone does not carry the size on every theme. */
export function hollowWords(id: string) {
  return [textHollowEmoji(id), hollowSize(id)].filter(Boolean).join(" ");
}

export const hollowTextEmoji = textHollowEmoji;
/** A jersey number: the two-digit emoji (7 is `number_07`), or `#7` in text when there is none. Never a score digit. */
export function jerseyEmoji(number: string) {
  const text = number.trim();
  if (!/^\d{1,2}$/.test(text)) return text ? `#${text}` : "";
  if (text === "0") return "#0";
  return textEmoji(`number_${text.padStart(2, "0")}`);
}
/** The same emoji for a button or a choice; none where a number has none. */
export function jerseyChoiceEmoji(number: string) {
  const text = number.trim();
  return /^\d{1,2}$/.test(text) && text !== "0"
    ? componentEmoji(`number_${text.padStart(2, "0")}` as EmojiName)
    : undefined;
}
/** A score: one digit emoji per digit. */
export const scoreEmoji = (score: number) =>
  Array.from(String(score), (digit) => textEmoji(`number_${digit}`)).join("");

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

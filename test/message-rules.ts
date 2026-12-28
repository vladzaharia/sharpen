import { RINK_GUIDES } from "../src/core/rink-guides";
import { ACTIONS, LINK, PRESS } from "../src/discord/parts";
import registered from "../src/discord-emoji-ids.json" with { type: "json" };
import { actionEmoji, COMPONENTS_V2, linkEmoji } from "../src/discord-layout";
import {
  componentEmoji,
  EMOJI_FAMILY_MEANING,
  EMOJI_MEANING,
} from "../src/emojis";
import { hostMode, internalPath, publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import { ICE_OWLS, SUB_GOALIES } from "../src/review/cast";
import { PACKS } from "../src/stick-puck/packs/index";
import { BOOKS } from "../src/team/rules/books/books";
import { workouts } from "../src/training/away/presets";
import { partsOf } from "./message-aggregate";

type Node = Record<string, unknown> & { type?: number };

const CUSTOM_EMOJI = /<a?:\w+:\d+>/g;
const GLYPHS = /[\p{Extended_Pictographic}▰▱━●─≈]/u;
/** Words that keep a capital inside a label: proper nouns and the two roles. */
const PROPER = new Set([
  // People named in headings: the cast the scenes draw, and the names unit tests give.
  ...[...ICE_OWLS, ...SUB_GOALIES].map(({ name }) => name),
  "Kim",
  "Rae",
  "Cap",
  "Alt",
  "Operator",
  "Rival",
  "Sub",
  // Teams the tests register players on.
  "Independent",
  "Owls",
  // The Captains' web app.
  "Rally",
  "Nik",
  "Captain",
  "Captains",
  "Alternate",
  "Alternates",
  "Sharpen",
  // The rink of the seed that has a guide.
  "Marta",
  "Iceplex",
  // What the drawing's question asks about and the places it offers.
  "Wed's",
  "Grill",
  "Dunlop's",
  "Discord",
  "Stick",
  "Puck",
  "FIRE",
  "PM",
  "AM",
  "I",
  "I'm",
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
  "Everett",
  // Module names, as MODULE_NAMES in src/copy.ts.
  "Sharpening",
  "Team",
  "Teams",
  "Ice",
  // The one name for sharpening without a reservation, as WALK_IN in src/copy.ts.
  "Walk-in",
  // The league players Which one are you? offers in the unit tests.
  "Doe",
  "Rowan",
]);
/** Values a test supplies as data: names of people, teams, rinks and servers. */
const DATA = [
  // A line or pair is named by its number.
  /\b(?:Line|Pair) \d\b(?! [A-Z])/g,
  // A drill's name starts its own sentence after its place in the plan.
  /(?<=\bDrill \d+ of \d+: )\p{Lu}/gu,
  // The club's day and time before a drill's name, "Sat 12:30 PM: Soft chip".
  /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d\d [AP]M: \p{Lu}/gu,
  // Training surface names use the spelling in TRAINING_TITLES.
  /\b(?:TrainAway|OnIce) Training\b/g,
  /#\d+/g,
  // Days are proper nouns.
  /\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/g,
  // The players of the seeded club (test/scenes/club.ts).
  /\b(?:Kim|Rae|Bo|Tay|Nik|Sam)\b/g,
  // The opponent of the Hone review tests.
  /(?<= vs )Lakers\b/g,
  // A person's name, where a line says who has the skates.
  /(?<=still with )\p{Lu}[^.\n]*/gu,
  // A month is a proper noun.
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/g,
  // The schedule and guide can use different official venue and sheet names.
  new RegExp(
    Object.values(PACKS)
      .flatMap((pack) => pack.rinks.map((rink) => rink.name))
      .concat(RINK_GUIDES.flatMap(({ name, sheets }) => [name, ...sheets]))
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|"),
    "g",
  ),
  // Official federation and league names keep the spelling used by their publishers.
  ...BOOKS.map(
    ({ name }) => new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"),
  ),
  /Blue Team|Red Team|First team|Large Ice|Small Ice|Rink \d|Player/g,
  /Ice Owls|Barn Owls|Fog Hawks|Puddle Ducks|Northshore|Wolves|Wolverines of th…|Wolverines of the Northern Valley|Shoresy|Pat Lee|Jamie Park|D. Portman|Theo Brandt|Bea\b|Kraken Community Iceplex|Sno-King \w+|Everett Community Ice Rink|Lynnwood Ice Center|Olympicview Arena|Kent Valley Ice Centre|Scale rink \d+|Slot \d|Friday game|Game night|Room \d+/g,
  // Opponents on the isolated mobile practice team.
  /\b(?:Lake Lanterns|Copper Kites|Gullwing Lynx)\b/g,
  // The people of the drawn scenes (test/scenes/club.ts).
  new RegExp(
    `\\b(?:${[...ICE_OWLS, ...SUB_GOALIES].map(({ name }) => name).join("|")}|Hans)\\b`,
    "g",
  ),
  // The kind of ice, as every message names it.
  /\bDrop-ins?\b/g,
  // Drop-in session names, as the rinks publish them.
  /Novice|Beginner|Lunch hockey|Weekend|SKAHL beginner|MH's chill|Rocco's|Women's|Moms|Youth|Skills & gameplay/g,
  // Workouts keep their names inside a sentence, and weekdays their capital.
  new RegExp(
    [...workouts.map((w) => w.title), "After work", "Bodyweight squat"].join(
      "|",
    ),
    "g",
  ),
  /\b(?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day(?:'s)?/g,
  // And the short form a heading uses, "on Wed's lines".
  /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)'s/g,
];
/** The product's own exceptions to the maps, by the words on the button. */
const byWords = (table: typeof LINK) =>
  new Map(
    Object.entries(table).map(([action, emoji]) => [
      ACTIONS[action as keyof typeof ACTIONS][0] as string,
      emoji || undefined,
    ]),
  );
const DRAWN_LINKS = byWords(LINK);
// "Watch clip" for more than one clip.
for (const words of ["Watch both", "Watch them"])
  DRAWN_LINKS.set(words, DRAWN_LINKS.get("Watch clip"));
const DRAWN_PRESSES = byWords(PRESS);
// A federation's own page wears the press's emoji, though the button is a link.
for (const { kind, name } of BOOKS)
  if (kind === "national")
    DRAWN_LINKS.set(`${name} page`, PRESS.source || undefined);
const drawnAs = (
  table: ReturnType<typeof byWords>,
  label: string,
  emoji: { id?: string } | undefined,
) => {
  const name = table.get(label);
  return table.has(label) && sameEmoji(emoji, name && componentEmoji(name));
};

/** A label in Title Case: a later word that starts with a capital and has a lowercase letter, not a proper noun. */
export function titleCase(label: string): boolean {
  // Names are listed with the straight apostrophe, messages carry the curly one.
  const words = DATA.reduce(
    (text, data) => text.replace(data, " "),
    label.replaceAll("’", "'"),
  )
    .replace(CUSTOM_EMOJI, " ")
    .split(/[\s·/(),:]+/)
    .filter(Boolean);
  return words.slice(1).some(
    (word, at) =>
      /^[A-Z][a-z']/.test(word) &&
      !PROPER.has(word.replace(/[?!.]$/, "")) &&
      // A word after a full stop starts a sentence.
      !/[.?!]$/.test(words[at] ?? ""),
  );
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
  // A draft, or the lines nobody has started on.
  lineup_draft: (line) => /\bdraft\b|\blines\b.*\b(open|not set)\b/i.test(line),
  lineup_published: (line) =>
    /\blineup\b|\blines\b.*\bsent\b/i.test(line) &&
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

/** The emojis a heading may carry: each states the message's status. A heading names its content in words. */
const STATUS_EMOJI =
  /^(?:denied|warning|complete|cancel|skipped|ring_low|blade|sync_failed|dm_blocked|game_cancelled|game_moved|roster_(?:full|short|scratch|spare)|lineup_(?:published|draft|rebuild)|susp_(?:active|served|likely)|appeal|pen_unknown|link_\w+|answer_(?:in|out|maybe|none|late|early)|rank_\w+)$/;

/** Whether the line has the team emoji, the one that stands for a team. */
const teamEmoji = (line: string) =>
  [...line.matchAll(CUSTOM_EMOJI)].some(
    (match) => tableName(/:(\d+)>/.exec(match[0])?.[1] ?? "") === "team",
  );

const sameEmoji = (
  a: { id?: string } | undefined,
  b: { id?: string } | undefined,
) => (a?.id ?? "") === (b?.id ?? "");

/** The rules every Discord message follows. Returns what this message breaks. */
/** What a message made of the parts keeps to: a short first line, four buttons a row, a picture that is described. */
function partViolations(parts: Node[], title: string): string[] {
  const found: string[] = [];
  const read = title
    .replace(CUSTOM_EMOJI, "")
    .replace(/<t:\d+:\w>/g, "in 2 days")
    .replace(/<[@#]&?\d+>/g, "@somebody")
    .replace(/^#+\s*|\*\*|\\(?=[\W_])/g, "")
    .trim();
  if ([...read].length > 60)
    found.push(`first line longer than 60 characters: ${read}`);
  const pictures = parts.flatMap((part) =>
    part.type === 12
      ? (part.items as Node[])
      : part.type === 9 && (part.accessory as Node | undefined)?.type === 11
        ? [part.accessory as Node]
        : [],
  );
  if (pictures.some(({ description }) => !String(description ?? "").trim()))
    found.push(`picture without a description: ${title}`);
  for (const part of parts) {
    if (part.type !== 1) continue;
    const row = (part.components as Node[]).filter(({ type }) => type === 2);
    if (row.length > 4) found.push(`more than 4 buttons in a row: ${title}`);
    if (row.length === 4 && row.some(({ emoji }) => emoji))
      found.push(`emoji in a row of 4 buttons: ${title}`);
  }
  return found;
}
export function messageViolations(message: unknown): string[] {
  if (!message || typeof message !== "object") return ["missing message body"];
  const found: string[] = [];
  const root = message as {
    components?: Node[];
    flags?: number;
    content?: unknown;
    embeds?: unknown[];
    allowed_mentions?: { parse?: unknown[] };
  };
  const { lines, controls: buttons } = partsOf(root);
  const title = lines[0] ?? "";
  if (typeof root.flags !== "number" || !(root.flags & COMPONENTS_V2))
    found.push(`missing Components V2 flag: ${title}`);
  if (!Array.isArray(root.components) || root.components.length === 0)
    found.push("message without a part");
  // The rules of src/discord/parts.ts, inside a card as well.
  else
    found.push(
      ...partViolations(
        root.components.flatMap((part) =>
          part?.type === 17 ? (part.components as Node[]) : [part],
        ),
        title,
      ),
    );
  // An edit may explicitly clear legacy content and embeds on the existing message.
  if (root.content != null || (root.embeds?.length ?? 0) > 0)
    found.push(`legacy content or embeds: ${title}`);
  if (root.allowed_mentions?.parse?.length)
    found.push(`mentions may only target explicit roles or users: ${title}`);
  if (buttons.length === 0) found.push(`no control: ${title}`);
  lines.forEach((line, at) => {
    const heading = /^#{1,3} /.test(line);
    const words = line
      .replace(CUSTOM_EMOJI, "")
      .replace(/^#+\s*/, "")
      .trim();
    if (heading && words.endsWith("."))
      found.push(`heading ends with a period: ${line}`);
    if (heading && titleCase(words)) found.push(`title case heading: ${line}`);
    if (heading)
      for (const match of line.matchAll(CUSTOM_EMOJI)) {
        const key = tableName(/:(\d+)>/.exec(match[0])?.[1] ?? "");
        if (key !== undefined && !STATUS_EMOJI.test(key))
          found.push(`heading emoji that is not a status: ${line}`);
      }
    // A team's mark heads a message or sits in a title only to tell teams apart in a list of several.
    if (
      // The first line, or the first line under a heading when the team emoji decorates another emoji instead of naming a team.
      (heading ||
        at === 0 ||
        (at === 1 && /<a?:\w+:\d+> <a?:\w+:\d+>/.test(line))) &&
      teamEmoji(line) &&
      // A list of several teams is a run of two or more lines that each carry a team's emoji.
      !(teamEmoji(lines[at - 1] ?? "") || teamEmoji(lines[at + 1] ?? ""))
    )
      found.push(`team emoji in a title: ${line}`);
    const bare = line
      .replace(CUSTOM_EMOJI, "")
      .replace(
        /\bnumber 00\b|<t:\d+:\w>|<[@#&]\d+>|https?:\S+|#\d+|\d+:\d+|\d{6,}/g,
        "",
      );
    if (/(?<![\d.])0[1-9]\b/.test(bare))
      found.push(`zero-padded number: ${line}`);
    if (
      /\b1 (?:pairs|slots|passes|cycles|games|players|sessions|teams|requests|hollows|rings|skaters|goalies|spares|(?:skater |goalie )?spots)\b|\((?:e?s)\)|\b(?:[02-9]|\d\d+) (?:pair|slot|pass|cycle|game|player|session|team|request|hollow|skater(?! spots?\b| and \d)|goalie(?! spots?\b)|spare|(?:skater |goalie )?spot)\b/.test(
        bare,
      )
    )
      found.push(`plural: ${line}`);
  });
  for (const line of lines) {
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
      // "Next" pages a list, except the private view of the next game.
      const paging =
        /^(?:Previous|Next)$/.test(label) &&
        !/^tm:(?:me|dm):.*:(?:next|my-games)$/.test(control.custom_id);
      const icon = paging ? undefined : actionEmoji(control.custom_id);
      // A button may carry less than the map gives (a control that shares an id with another meaning), never more.
      if (
        emoji &&
        !drawnAs(DRAWN_PRESSES, label, emoji) &&
        !sameEmoji(emoji, icon && componentEmoji(icon))
      )
        found.push(`emoji not from the action map: ${control.custom_id}`);
      const key = emoji?.id ? tableName(emoji.id) : undefined;
      const words = key ? BUTTON_WORDS[key] : undefined;
      if (words && !words.test(label))
        found.push(`${key} on a button of another meaning: ${label}`);
      // Stopping an ask cancels no session, so "Cancel ask" keeps its words alone.
      if (/^Cancel\b(?!.* ask$)/i.test(label) && key !== "cancel")
        found.push(`cancel button without the cancel emoji: ${label}`);
    } else if (typeof control.url === "string") {
      if (
        !drawnAs(DRAWN_LINKS, label, emoji) &&
        // A link that does what a press does elsewhere wears that action's sign.
        !drawnAs(DRAWN_PRESSES, label, emoji) &&
        !sameEmoji(emoji, componentEmoji(linkEmoji(control.url)))
      )
        found.push(`emoji not from the link map: ${label}`);
      if (
        label === "Open dashboard" &&
        !/^\/dashboard/.test(internalPath(new URL(control.url)))
      )
        found.push(`Open dashboard that leads elsewhere: ${control.url}`);
    }
  }
  // A link to Sharpen, in a button, a picture or the text, is on the host that serves its page.
  for (const [link] of JSON.stringify(message).matchAll(
    /https:\/\/[^\s"\\)<>\]]+/g,
  )) {
    const url = URL.parse(link);
    if (!url || hostMode(url.hostname) === "single") continue;
    const served = publicUrl(internalPath(url), CANONICAL_ORIGIN);
    if (served.split(/[?#]/)[0] !== `${url.origin}${url.pathname}`)
      found.push(`link not built with publicUrl: ${link}`);
  }
  return found;
}

/** What a form must keep to, or Discord refuses it: unique choices, and filled-in ones between the least and the most. */
export function formViolations(form: unknown): string[] {
  const found: string[] = [];
  for (const { component } of (form as { components?: Node[] }).components ??
    []) {
    const field = component as Node | undefined;
    if (!field) continue;
    const id = String(field.custom_id);
    const options = (field.options ?? []) as Node[];
    const values = options.map((o) => String(o.value));
    if (new Set(values).size !== values.length)
      found.push(`form choices with one value twice: ${id}`);
    const filled = [
      ...options.filter((o) => o.default).map((o) => String(o.value)),
      ...((field.default_values ?? []) as Node[]).map((o) => String(o.id)),
    ];
    if (!filled.length) continue;
    const most = Number(
      field.max_values ?? (field.type === 22 ? options.length : 1),
    );
    if (
      new Set(filled).size !== filled.length ||
      filled.length < Number(field.min_values ?? 1) ||
      filled.length > most
    )
      found.push(`form filled in outside its least and most: ${id}`);
  }
  return found;
}

/** Replies and edits contain messages. Defers, modals and autocomplete do not. */
export function interactionMessages(value: unknown): unknown[] {
  if (!value || typeof value !== "object" || !("data" in value)) return [];
  if (!("type" in value) || (value.type !== 4 && value.type !== 7)) return [];
  return [value.data];
}

/** Inspect Discord writes by their endpoint, regardless of the payload flags. */
export async function discordRequestMessages(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<unknown[]> {
  const request = input instanceof Request ? input : undefined;
  const target = request?.url ?? String(input);
  if (!target.startsWith("https://discord.com/api/")) return [];
  const method = init?.method ?? request?.method ?? "GET";
  if (method !== "POST" && method !== "PATCH") return [];
  const path = new URL(target).pathname.replace(/^\/api\/v\d+/, "");
  const messageWrite =
    method === "POST"
      ? /^\/(?:channels\/[^/]+\/messages|webhooks\/[^/]+\/[^/]+)$/.test(path)
      : /^\/(?:channels\/[^/]+|webhooks\/[^/]+\/[^/]+)\/messages\/[^/]+$/.test(
          path,
        );
  const thread = method === "POST" && /^\/channels\/[^/]+\/threads$/.test(path);
  if (!messageWrite && !thread) return [];

  let body: unknown;
  try {
    let raw: unknown = init?.body ?? (await request?.clone().text());
    if (raw instanceof FormData) raw = raw.get("payload_json");
    if (typeof raw === "string") body = JSON.parse(raw);
  } catch {
    // A message endpoint without a JSON body fails validation below.
  }
  if (messageWrite) return [body];
  return body && typeof body === "object" && "message" in body
    ? [body.message]
    : [];
}

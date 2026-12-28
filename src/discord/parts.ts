/**
 * How a Discord message is put together. Pick the kind, give it words, facts and at most four buttons a row;
 * whom it rings is not said here but in `rings.ts`, by the name the message is queued under.
 *
 *   ticket({
 *     face,                                       // the drawn picture, with its alt text
 *     say: "Northshore at Iceplex, Rink 2",       // the first line, at most 60 characters
 *     facts: [["clock", "Puck drop", "9:30 PM"]],
 *     buttons: answers((answer) => `tm:game:${id}:${answer}`),
 *   })
 *
 * Kinds: ticket, stubs, sentence, sheet, view, form, refusal, alert, jobs. A refusal is made with `refuse`
 * (`refusals.ts`), which knows the next step. A button's emoji comes from the action map, by its custom id.
 */
import {
  ALL_DRILLS,
  JOIN_ACCEPT,
  JOIN_DECLINE,
  JOIN_TAKE_BACK,
  REVIEWS,
  SHEET_WORDS,
  START_HERE,
  STEP_DONE,
  STEP_NOT_DONE,
  WATCH_REPLAY,
  WORKOUT_LOG,
} from "../copy";
import {
  actionEmoji,
  built,
  chosenEmoji,
  escapeMarkdown,
  linkEmoji,
  messageRows,
  withoutEmoji,
} from "../discord-layout";
import { componentEmoji, type EmojiName, textEmoji } from "../emojis";
import {
  described,
  PICTURE_FILE,
  type PictureSpec,
  pictureFile,
} from "../pictures/spec";
import { type Message, type MessageRows, noMentions } from "../protocol";

const V2 = 32768;
const PRIVATE = 64;

export type Part = NonNullable<Message["components"]>[number];
type Row = Extract<Part, { type: 1 }>;
type RowOf = Row["components"][number];
type Section = Extract<Part, { type: 9 }>;
export type Button = Extract<RowOf, { type: 2 }>;
/** One row: a fifth button does not compile. */
export type Buttons =
  | readonly [Button]
  | readonly [Button, Button]
  | readonly [Button, Button, Button]
  | readonly [Button, Button, Button, Button];
/** One row of buttons, or several. */
export type Rows = Buttons | readonly Buttons[];
/** `[emoji, label, value]`, or a line that is already written. */
export type Fact = readonly [EmojiName, string, string] | string;
export type Thumb = { url: string; description: string };
type Face = PictureSpec;
type Words = { say: string; note?: string };
type Maybe<T> = T | false | null | undefined;

/* ---- words */
export const cut = (words: string, most = 24) => {
  const letters = [...words];
  return letters.length > most
    ? `${letters
        .slice(0, most - 1)
        .join("")
        .trimEnd()}…`
    : words;
};
/** A name someone typed, short and without markup. */
export const name = (typed: string) => escapeMarkdown(cut(typed));
export const list = (words: readonly string[], last = "and") =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
/** Names already written, the first `most` of them. */
export const atMost = (written: readonly string[], most = 20) =>
  written.length > most
    ? `${written.slice(0, most).join(", ")} and ${written.length - most} more`
    : list(written);
export const names = (people: readonly string[], most = 20) =>
  atMost(people.map(name), most);
/** Without a label only the value stands beside its emoji. */
export const fact = (emoji: EmojiName, label: string, value: string) =>
  `${textEmoji(emoji)} ${label ? `**${label}:** ` : ""}${value}`;

/* ---- buttons */
/** The links whose own emoji their address does not tell. */
export const LINK: Partial<Record<Action, EmojiName | false>> = {
  week: false,
  dashboard: "dashboard",
  howto: "drill",
  watch: "hone_plus",
  site: "venue",
  guide: "rink",
  session: "blade",
  moveplayers: false,
  setupseason: false,
  openseason: false,
  sheet: false,
  opensharpen: "sharpen",
  therule: "rules",
  report: false,
  finish: false,
};
/** The presses whose emoji their custom id does not tell, or that carry none:
 * "Open the game" says neither word of the manage emoji, and the question before a drop is words alone. */
export const PRESS: Partial<Record<Action, EmojiName | false>> = {
  // A tick means saved, so the button that saves does not wear one.
  setdone: false,
  notme: false,
  practiceit: "drill",
  mismatch: false,
  finishworkout: false,
  open: false,
  leave: false,
  stay: false,
  again: "sync",
  back: "back",
  next: false,
  calendar: false,
  drop: "answer_out",
  undo: "undo",
  takeback: "undo",
  stepundo: "undo",
  withdraw: "undo",
  leavelist: "waitlist",
  mine: "stats",
  lines: false,
  source: "league",
  leaguecard: "league",
  else: false,
  find: false,
  logit: false,
  session: "blade",
  browse: "radius_ring",
  askhollow: "request",
  create: "sharpening",
  keepit: false,
  sweater: false,
  sweatergoal: false,
  sweaterother: false,
  sweaterchange: false,
  markin: false,
  leaveout: false,
  approvesub: false,
  bench: false,
  byoverview: false,
  byhollow: false,
  bymember: false,
  tell: false,
  manage: false,
  news: false,
  askteam: false,
  mend: false,
  take: false,
  vote: false,
  closeask: false,
  pull: false,
  addsusp: "susp_active",
  notsusp: false,
  appealsent: "appeal",
  ownappeal: "appeal",
  teammates: false,
};
const LOOK = { main: 1, plain: 2, yes: 3, danger: 4 } as const;
/** What every button is called, and how it looks. A word stands here once. */
export const ACTIONS = {
  in: ["In", "yes"],
  maybe: ["Maybe", "plain"],
  out: ["Out", "plain"],
  more: ["More", "plain"],
  know: ["I know a goalie", "main"],
  ontime: ["I’m on time after all", "plain"],
  here: ["Tell the Captain I’m here", "main"],
  bring: ["I know a skater", "main"],
  open: ["Open the game", "plain"],
  site: ["Arena site", "plain"],
  dashboard: ["Open the dashboard", "plain"],
  ask: ["Ask", "main"],
  askmore: ["Ask more", "plain"],
  else: ["Someone else", "plain"],
  find: ["Find one", "plain"],
  stop: ["Stop asking", "plain"],
  doall: ["Do all", "plain"],
  list: ["Show me", "plain"],
  lines: ["Lineup", "plain"],
  reopen: ["Open it again", "main"],
  leavelist: ["Leave the waitlist", "plain"],
  stats: ["Game stats", "plain"],
  mine: ["My stats", "plain"],
  next: ["Next", "plain"],
  board: ["Leaders", "plain"],
  season: ["My season", "plain"],
  calendar: ["Calendar", "plain"],
  training: ["Training", "plain"],
  hone: ["Hone+", "plain"],
  myreview: [REVIEWS, "plain"],
  notme: ["Not my number", "plain"],
  practiceit: ["Practice it", "main"],
  mismatch: ["Remove it", "danger"],
  watch: ["Watch clip", "plain"],
  all: ["Everything", "plain"],
  back: ["Back", "plain"],
  anotherdrill: ["Another", "plain"],
  again: ["Try again", "main"],
  undo: ["Undo", "plain"],
  leave: ["Drop out", "danger"],
  stay: ["Stay in", "plain"],
  keep: ["Keep ours", "plain"],
  use: ["Use theirs", "main"],
  score: ["Enter the score", "main"],
  sessions: ["Other sessions", "plain"],
  slots: ["See the slots", "plain"],
  browse: ["Browse hollows", "plain"],
  rulelist: ["Browse rules", "plain"],
  askhollow: ["Request a hollow", "plain"],
  requests: ["My requests", "plain"],
  withdraw: ["Take it back", "plain"],
  older: ["Next page", "plain"],
  newer: ["Previous page", "plain"],
  past: ["Sharpening history", "plain"],
  pairs: ["Sharpening history", "plain"],
  create: ["Schedule", "main"],
  nothanks: ["No thanks", "plain"],
  channel: ["Open the channel", "plain"],
  change: ["Change hollow", "plain"],
  giveup: ["Cancel reservation", "danger"],
  reserve: ["Reserve a slot", "yes"],
  sure: ["Yes, reserve", "yes"],
  session: ["Open the session", "plain"],
  note: ["Add a note", "plain"],
  guide: ["Rink guide", "plain"],
  post: ["Post it again", "main"],
  drop: ["Can’t make it", "plain"],
  late: ["Running late", "plain"],
  down: ["Tonight’s ticket", "plain"],
  reminders: ["Reminders", "plain"],
  going: ["I’m going", "yes"],
  goal: ["I’m in goal", "main"],
  notgoing: ["Not going", "plain"],
  went: ["I went", "yes"],
  wentgoal: ["I was in goal", "main"],
  notwent: ["Didn’t go", "plain"],
  lastweek: ["Last week", "plain"],
  another: ["Another time", "plain"],
  days: ["Other days", "plain"],
  source: ["League’s own page", "plain"],
  websearch: ["Search on the web", "plain"],
  byhand: ["Search again", "main"],
  week: ["This week’s post", "plain"],
  card: ["Change my profile", "main"],
  register: ["Register", "main"],
  tel: ["Phone number", "plain"],
  leaguecard: ["League profile", "plain"],
  subs: ["Sub requests", "plain"],
  mein: ["I’m in", "yes"],
  cant: ["Can’t", "plain"],
  block: ["Block sender", "plain"],
  addplan: ["Add to my plan", "main"],
  unplan: ["Remove from plan", "plain"],
  adjust: ["Adjust plan", "plain"],
  saveit: ["Save", "plain"],
  unsave: ["Unsave", "plain"],
  howto: ["Open it", "plain"],
  logit: ["Log it", "plain"],
  search: ["Search drills", "plain"],
  searchagain: ["Search again", "main"],
  saved: ["Saved drills", "plain"],
  surprise: ["Surprise me", "plain"],
  library: [ALL_DRILLS, "plain"],
  myplan: ["My plan", "plain"],
  groupplan: ["Group plan", "plain"],
  start: ["Start", "main"],
  usesession: ["Use this plan", "main"],
  replaceplan: ["Replace it", "main"],
  keepplan: ["Keep my plan", "plain"],
  sharesession: ["Share the plan", "plain"],
  forget: ["Remove from log", "danger"],
  copysession: ["Copy plan", "main"],
  stopsharing: ["Stop sharing", "danger"],
  nextdrill: ["Done, next drill", "main"],
  complete: ["Complete session", "main"],
  confirmlog: ["Confirm completion", "main"],
  rotate: ["Swap roles", "plain"],
  buildplan: ["Build a plan", "main"],
  changeplan: ["Change", "plain"],
  adddrill: ["Add a drill", "plain"],
  done: ["Done", "main"],
  readymade: ["Ready-made plans", "plain"],
  setdone: ["Set done", "main"],
  changeset: ["Change this set", "plain"],
  pause: ["Pause", "plain"],
  goon: ["Go on", "main"],
  skiprest: ["Skip the rest", "plain"],
  more15: ["15 seconds more", "plain"],
  endit: ["End workout", "plain"],
  finishworkout: ["Finish workout", "main"],
  addexercise: ["Add exercise", "main"],
  moveup: ["Move up", "plain"],
  takeout: ["Remove", "plain"],
  clearnames: ["Clear names", "plain"],
  timer: ["Session timer", "plain"],
  openplan: ["Open plan", "plain"],
  openapp: ["Open in app", "plain"],
  report: ["Report", "plain"],
  person: ["Player", "plain"],
  logmore: ["Log a drill", "main"],
  routine: ["Save as a routine", "plain"],
  workoutlog: [WORKOUT_LOG, "plain"],
  findmove: ["Find an exercise", "plain"],
  findworkout: ["Find workouts", "plain"],
  theworkout: ["The workout", "plain"],
  onice: ["On the ice", "plain"],
  repeat: ["Do it again", "main"],
  removelog: ["Remove from log", "plain"],
  removeit: ["Remove", "danger"],
  removeexercise: ["Remove", "danger"],
  buildworkout: ["Build a workout", "plain"],
  deleteroutine: ["Delete", "danger"],
  opendrill: ["Open drill", "main"],
  alldrills: ["All drills", "plain"],
  trainaway: ["TrainAway", "plain"],
  coachhome: ["Coaching", "plain"],
  skillplan: ["Skill plan", "plain"],
  stepdone: [STEP_DONE, "main"],
  stepundo: [STEP_NOT_DONE, "plain"],
  stepahead: [START_HERE, "main"],
  stepstart: [START_HERE, "main"],
  reviewedclips: ["Reviewed clips", "plain"],
  fullcoaching: ["Full coaching", "plain"],
  scrimmagelist: ["Scrimmages", "plain"],
  pairdone: ["Done", "yes"],
  ringon: ["Change the ring", "yes"],
  skip: ["Skip", "plain"],
  walkin: ["Add Walk-in", "plain"],
  bench: ["Back to the list", "main"],
  keepit: ["Keep it", "plain"],
  sweater: ["Sweater", "plain"],
  sweatergoal: ["In goal", "plain"],
  sweaterother: ["Another", "plain"],
  sweaterchange: ["Change sweater", "plain"],
  callsession: ["Cancel session", "danger"],
  rings: ["All rings", "plain"],
  ring: ["View ring", "plain"],
  log: ["Log sharpening", "main"],
  replace: ["Replace ring", "plain"],
  off: ["Take out of use", "plain"],
  shopstats: ["Statistics", "plain"],
  byoverview: ["Overview", "plain"],
  byhollow: ["By hollow", "plain"],
  bymember: ["By member", "plain"],
  remind: ["Remind", "main"],
  markin: ["Mark in", "yes"],
  leaveout: ["Leave out", "plain"],
  sendlines: ["Send lines", "yes"],
  sendanyway: ["Send anyway", "plain"],
  swaptwo: ["Swap two", "plain"],
  rebuild: ["Rebuild", "main"],
  keepmine: ["Keep mine", "plain"],
  approvesub: ["Approve", "main"],
  rally: ["Open in Rally", "plain"],
  therule: ["The rule", "plain"],
  moveplayers: ["Move players in Rally", "plain"],
  askdone: ["Done", "yes"],
  askno: ["Dismiss", "plain"],
  accept: [JOIN_ACCEPT, "yes"],
  decline: [JOIN_DECLINE, "plain"],
  tell: ["Write to the team", "plain"],
  askteam: ["Ask the team", "plain"],
  mend: ["Change", "plain"],
  take: ["Take down", "danger"],
  vote: ["Vote", "plain"],
  addplayer: ["Add player", "plain"],
  closeask: ["Close it", "main"],
  allthere: ["All were there", "main"],
  missing: ["Somebody was missing", "plain"],
  fixmvp: ["Change the MVP", "plain"],
  manage: ["Who’s in", "plain"],
  news: ["Team news", "plain"],
  pull: ["Take out of the lines", "main"],
  addsusp: ["Add suspension", "main"],
  notsusp: ["Not suspended", "plain"],
  appealsent: ["Appeal sent", "main"],
  ownappeal: ["I sent an appeal", "main"],
  finish: ["Finish on the dashboard", "plain"],
  teammates: ["Ask to join", "main"],
  takeback: [JOIN_TAKE_BACK, "plain"],
  opensharpen: ["Open Sharpen", "plain"],
  setupseason: ["Set up season", "plain"],
  openseason: ["Open season", "plain"],
  sheet: [SHEET_WORDS.open, "plain"],
  findgoalie: ["Ask for a goalie", "main"],
} as const satisfies Record<string, readonly [string, keyof typeof LOOK]>;
export type Action = keyof typeof ACTIONS;

/** Drawn with words alone, whatever the same id carries elsewhere. */
const PLAIN: ReadonlySet<Action> = new Set([
  "myreview",
  "in",
  "maybe",
  "out",
  "card",
  "board",
  "open",
  "reserve",
  "sure",
  "sessions",
  "slots",
  "past",
  "pairs",
  "requests",
  "withdraw",
  "older",
  "newer",
]);
/** `to`: a custom id, or an https address. `label` only where the button names a person or a day. */
export function press(
  action: Action,
  to: string,
  { label, look }: { label?: string; look?: keyof typeof LOOK } = {},
): Button {
  const words = cut(label ?? ACTIONS[action][0], 80);
  if (to.startsWith("https://")) {
    const chosen = LINK[action] ?? PRESS[action];
    const name = chosen ?? linkEmoji(to);
    const emoji = name && componentEmoji(name);
    const link: Button = {
      type: 2,
      style: 5,
      label: words,
      url: to,
      ...(emoji && { emoji }),
    };
    if (chosen === false) return withoutEmoji(link);
    return chosen ? chosenEmoji(link, chosen) : link;
  }
  const icon = PLAIN.has(action)
    ? undefined
    : (PRESS[action] ?? actionEmoji(to));
  const emoji = icon && componentEmoji(icon);
  const button: Button = {
    type: 2,
    style: LOOK[look ?? ACTIONS[action][1]],
    label: words,
    custom_id: to,
    ...(emoji && { emoji }),
  };
  if (PLAIN.has(action)) return withoutEmoji(button);
  const chosen = PRESS[action];
  return chosen ? chosenEmoji(button, chosen) : button;
}
/** Four buttons do not fit on a phone with their emoji. */
export const row = (buttons: Buttons): Row => ({
  type: 1,
  components:
    buttons.length > 3
      ? buttons.map((button) => {
          const { emoji: _, ...plain } = button as Button & { emoji?: object };
          return plain as Button;
        })
      : [...buttons],
});
/** Rows put together elsewhere: their emoji and order as the action map has them, four buttons a row, three beside a link, which keeps its emoji. */
export const rowsOfFour = (given: MessageRows): Row[] =>
  messageRows(given).flatMap((one) => {
    if (!one.components.every((part) => part.type === 2)) return [one as Row];
    const all = one.components as unknown as Button[];
    const kept: Row[] = [];
    for (let at = 0, size = 4; at < all.length; at += size) {
      size = all.slice(at, at + 4).some((part) => part.style === 5) ? 3 : 4;
      kept.push(row(all.slice(at, at + size) as unknown as Buttons));
    }
    return kept;
  });
/** The text of lines that one message takes, each with its break. */
export const PAGE_TEXT = 3600;
/** The lines that fit in one message, and how many did not. */
export const fitted = (lines: readonly string[], most = PAGE_TEXT) => {
  let length = 0;
  const kept = lines.filter((line) => {
    length += line.length + 1;
    return length <= most;
  });
  return kept.length < lines.length
    ? [...kept, `… ${lines.length - kept.length} more`]
    : kept;
};
const isRows = (rows: Rows): rows is readonly Buttons[] =>
  Array.isArray(rows[0]);
const rows = (buttons?: Rows): Row[] =>
  !buttons?.length ? [] : isRows(buttons) ? buttons.map(row) : [row(buttons)];
/** In, Maybe, Out, More. `day` where two games stand in one message, so that a screen reader hears which. */
export const answers = (
  to: (answer: "in" | "maybe" | "out" | "more") => string,
  day?: string,
): Buttons => {
  const answer = (action: "in" | "maybe" | "out") =>
    press(action, to(action), {
      label: day && `${ACTIONS[action][0]} ${day}`,
    });
  return [
    answer("in"),
    answer("maybe"),
    answer("out"),
    press("more", to("more")),
  ];
};
/** A choice from a list. The present one is marked with `now`. */
export const pick = (
  id: string,
  placeholder: string,
  options: readonly {
    label: string;
    value: string;
    note?: string;
    emoji?: EmojiName;
    /** One of several present ones, in a list that takes more than one. */
    on?: boolean;
  }[],
  now?: string,
  /** Any number of them, none included; a number: from one to that many. */
  many?: boolean | number,
): Row => ({
  type: 1,
  components: [
    {
      type: 3,
      custom_id: id,
      placeholder,
      ...(many && {
        min_values: many === true ? 0 : 1,
        max_values: Math.min(options.length, many === true ? 25 : many),
      }),
      options: options.slice(0, 25).map(({ label, value, note, emoji, on }) => {
        const icon = emoji && componentEmoji(emoji);
        return {
          label: cut(label, 100),
          value,
          ...(note && { description: cut(note, 100) }),
          ...(icon && { emoji: icon }),
          ...((on || value === now) && { default: true }),
        };
      }),
    },
  ],
});

/* ---- pieces */
export const text = (content: string): Part => ({ type: 10, content });
export const line: Part = { type: 14, spacing: 2 };
/** A cut name ends in "…", which takes no period behind it. */
const noFourth = (words: string) => words.replaceAll("….", "…");
const headed = ({ say, note }: Words) =>
  noFourth(`### ${say}${note ? `\n${note}` : ""}`);
const head = (words: Words) => text(headed(words));
const bold = ({ say, note }: Words) =>
  `**${noFourth(say)}**${note ? `\n${noFourth(note)}` : ""}`;
const facts = (given: readonly Maybe<Fact>[] = []) =>
  given
    .filter((one): one is Fact => !!one)
    .map((one) => (typeof one === "string" ? one : fact(...one)))
    .join("\n");
const factText = (given?: readonly Maybe<Fact>[]) => {
  const words = facts(given);
  return words ? text(words) : undefined;
};
const attached = (face: Face): Thumb => ({
  url: `attachment://${PICTURE_FILE}`,
  description: described(face),
});
const pic = (face: Face): Part => {
  const { url, description } = attached(face);
  return { type: 12, items: [{ media: { url }, description }] };
};
const lined = (groups: readonly (readonly Part[])[]) =>
  groups.flatMap((group, at) => (at ? [line, ...group] : [...group]));
function message(parts: readonly Maybe<Part>[], face?: Face): Message {
  return built({
    flags: V2,
    components: parts.filter((part): part is Part => !!part),
    allowed_mentions: noMentions,
    ...(face && { pictures: [face] }),
  });
}
/** The answer to a press that only the person who pressed sees. */
export const only = (shown: Message): Message => ({
  ...shown,
  flags: V2 | PRIVATE,
});

/* ==== the kinds ==== */
/** One picture above the words, the first line, the facts and the answers. */
export const ticket = (
  given: Words & {
    face?: Face;
    facts?: readonly Maybe<Fact>[];
    buttons?: Rows;
    /** Parts that stand between the facts and the buttons. */
    above?: readonly Part[];
    /** Parts that stand under the buttons. */
    below?: readonly Part[];
  },
) => {
  const { face } = given;
  return message(
    [
      face && pic(face),
      head(given),
      factText(given.facts),
      ...(given.above ?? []),
      ...rows(given.buttons),
      ...(given.below ?? []),
    ],
    face,
  );
};

/** A list of like things, each a card with its picture and its words, under one first line and over one row of answers. */
export const cardsOf = (given: {
  say: string;
  /** The color of every card's edge. */
  edge: number;
  cards: readonly { face?: Face; words: string }[];
  /** What stands under the cards. */
  after?: string;
  buttons?: Rows;
}): Message => {
  const pictures: Face[] = [];
  const cards = given.cards.map(({ face, words }): Part => {
    if (face) pictures.push(face);
    const url = `attachment://${pictureFile(pictures.length - 1)}`;
    return {
      type: 17,
      accent_color: given.edge,
      components: [
        ...(face
          ? [
              {
                type: 12 as const,
                items: [{ media: { url }, description: described(face) }],
              },
            ]
          : []),
        { type: 10, content: words },
      ],
    };
  });
  return {
    ...message([
      head({ say: given.say }),
      ...cards,
      given.after ? text(given.after) : undefined,
      ...rows(given.buttons),
    ]),
    ...(pictures.length && { pictures }),
  };
};

/** Words with a small picture beside them. */
const beside = (content: string, { url, description }: Thumb): Part => ({
  type: 9,
  components: [{ type: 10, content }],
  accessory: { type: 11, media: { url }, description },
});
type Stub = Words & { thumb?: Thumb; buttons?: Rows };
const stub = (one: Stub): Part =>
  one.thumb ? beside(bold(one), one.thumb) : text(bold(one));
/** Several games or times as short lines: five at most, then a button to the rest. */
export const stubs = (
  given: Words & {
    items:
      | readonly [Stub]
      | readonly [Stub, Stub]
      | readonly [Stub, Stub, Stub]
      | readonly [Stub, Stub, Stub, Stub]
      | readonly [Stub, Stub, Stub, Stub, Stub];
    buttons?: Rows;
  },
) =>
  message([
    head(given),
    ...lined(given.items.map((one) => [stub(one), ...rows(one.buttons)])),
    (given.items.length > 1 || given.buttons) && line,
    ...rows(given.buttons),
  ]);

/** A sentence and its buttons. `mark` only where the message is that status. */
export const sentence = (
  given: Words & {
    mark?: EmojiName;
    select?: Row;
    buttons?: Rows;
    more?: readonly Part[];
  },
) =>
  message([
    text(`${given.mark ? `${textEmoji(given.mark)} ` : ""}${bold(given)}`),
    given.select,
    ...rows(given.buttons),
    ...(given.more ?? []),
  ]);

const grouped = (group: { say?: string; facts: readonly Maybe<Fact>[] }) =>
  text(
    [group.say && `**${group.say}**`, facts(group.facts)]
      .filter(Boolean)
      .join("\n"),
  );

/** Figures, in groups. */
export const sheet = (
  given: Words & {
    face?: Face;
    groups: readonly { say?: string; facts: readonly Maybe<Fact>[] }[];
    /** Lists to choose from, above the buttons. */
    picks?: Row[];
    buttons?: Rows;
  },
) =>
  message(
    [
      given.face && pic(given.face),
      head(given),
      ...lined(
        given.groups
          .filter((group) => group.say || facts(group.facts))
          .map((group) => [grouped(group)]),
      ),
      ...(given.picks ?? []),
      ...rows(given.buttons),
    ],
    given.face,
  );

/** A message carries one drawn file: the picture on top, or the player's plate beside the first words. */
type Drawn =
  | { picture?: Face; plate?: Words & { thumb: Thumb } }
  | { picture?: undefined; plate?: Words & { face: Face } };
type Shown = {
  done?: string;
  /** The done line's emoji, when it says more than "done". */
  mark?: EmojiName;
  body: readonly Part[];
  /** Left out where the picker is all there is to do. */
  ways?: Buttons;
};
/**
 * The private place. `done`: what the last press did. `picture`: on top. `plate`: the first words with a player
 * beside them, from an address (`thumb`) or drawn (`face`). `ways`: the tabs, or Back and Next.
 */
export function view(
  given: Shown &
    (
      | { picture: Face; plate?: Words & { thumb: Thumb } }
      | { picture?: undefined; plate: Words & { face: Face } }
    ),
): Message & { pictures: PictureSpec[] };
export function view(given: Drawn & Shown): Message;
export function view({
  done,
  mark = "complete",
  picture,
  plate,
  body,
  ways,
}: Drawn & Shown): Message {
  const face = plate && "face" in plate ? plate.face : undefined;
  const thumb =
    plate && "thumb" in plate ? plate.thumb : face && attached(face);
  return only(
    message(
      [
        !!done && text(`${textEmoji(mark)} **${done}**`),
        !!done && line,
        picture && pic(picture),
        plate && thumb && beside(headed(plate), thumb),
        ...body,
        !!ways && line,
        !!ways && row(ways),
      ],
      picture ?? face,
    ),
  );
}
type Place = "next" | "calendar" | "training" | "hone" | "all";
/**
 * The row of the private place, never with a button for the page it stands on:
 * on one of the four the other three, on any other page Next, Calendar,
 * Everything.
 */
export const tabs = (
  on: Place | undefined,
  to: (view: Place) => string,
  plus = false,
): Buttons => {
  const places: Place[] = [
    "next",
    "calendar",
    plus ? "hone" : "training",
    "all",
  ];
  const shown =
    on && places.includes(on)
      ? places.filter((view) => view !== on)
      : (["next", "calendar", "all"] as const);
  return shown.map((view) => press(view, to(view))) as unknown as Buttons;
};

/** Nothing was saved. `say`: what did not happen and the fact behind it; `note`: what now. Use `refuse`. */
export const refusal = (
  given: Words & { select?: Row; buttons: Rows },
): Message => only(sentence({ ...given, mark: "denied" }));

/** To the Captain: a question, with the answer as the first button. */
export const alert = (
  given: Words & {
    face?: Face;
    facts?: readonly Maybe<Fact>[];
    select?: Row;
    buttons: Rows;
  },
) =>
  message(
    [
      given.face && pic(given.face),
      head(given),
      factText(given.facts),
      given.select,
      ...rows(given.buttons),
    ],
    given.face,
  );

/** Several troubles in one message: a line each, and beside it the press that settles it. */
export const jobs = (
  given: Words & {
    items: readonly (Words & { button: Button })[];
    /** Figures under the lines, in groups. */
    groups?: readonly { say?: string; facts: readonly Maybe<Fact>[] }[];
    buttons: Buttons;
  },
) =>
  message([
    head(given),
    ...lined(
      given.items.map((one): Section[] => [
        {
          type: 9,
          components: [{ type: 10, content: bold(one) }],
          accessory: one.button,
        },
      ]),
    ),
    ...(given.groups?.length
      ? [line, ...lined(given.groups.map((group) => [grouped(group)]))]
      : []),
    line,
    row(given.buttons),
  ]);

/* ---- forms */
type Option = { label: string; value: string; note?: string; on?: boolean };
const option = ({ label, value, note, on }: Option) => ({
  label: cut(label, 100),
  value,
  ...(note && { description: cut(note, 100) }),
  ...(on && { default: true }),
});
const field = (label: string, component: object, description?: string) => ({
  type: 18 as const,
  label: cut(label, 45),
  ...(description && { description: cut(description, 100) }),
  component,
});
const said = (content: string) => ({ type: 10 as const, content });
export type Field = ReturnType<typeof field> | ReturnType<typeof said>;
/** The fields of a form. */
export const F = {
  /** A line of words above the fields. */
  say: said,
  choose: (
    id: string,
    label: string,
    options: readonly Option[],
    /** A line above the choices. */
    about?: string,
  ) =>
    field(
      label,
      { type: 21, custom_id: id, options: options.map(option) },
      about,
    ),
  tick: (id: string, label: string, options: readonly Option[]) =>
    field(label, {
      type: 22,
      custom_id: id,
      options: options.map(option),
      min_values: 0,
      max_values: options.length,
      required: false,
    }),
  write: (
    id: string,
    label: string,
    {
      long = false,
      must = false,
      max = 100,
      value = "",
      hint = "",
      about,
    }: {
      long?: boolean;
      must?: boolean;
      max?: number;
      value?: string;
      hint?: string;
      /** A line above the field, which stays while it is filled in. */
      about?: string;
    } = {},
  ) =>
    field(
      label,
      {
        type: 4,
        custom_id: id,
        style: long ? 2 : 1,
        required: must,
        max_length: max,
        ...(value && { value }),
        ...(hint && { placeholder: hint }),
      },
      about,
    ),
  select: (
    id: string,
    label: string,
    options: readonly Option[],
    must = true,
    hint = "",
    /** A line above the list. */
    about?: string,
  ) =>
    field(
      label,
      {
        type: 3,
        custom_id: id,
        required: must,
        placeholder: hint || "Pick one",
        options: options.slice(0, 25).map(option),
      },
      about,
    ),
  person: (id: string, label: string, must = false) =>
    field(label, {
      type: 5,
      custom_id: id,
      required: must,
      placeholder: "Pick a person",
    }),
  /** A list that takes any number of its options, none included. */
  many: (id: string, label: string, options: readonly Option[]) =>
    field(label, {
      type: 3,
      custom_id: id,
      required: false,
      min_values: 0,
      max_values: options.length,
      options: options.map(option),
    }),
};
/** A form opens on a press and never by itself. Discord takes five fields. */
export const form = (
  id: string,
  title: string,
  fields:
    | readonly [Field]
    | readonly [Field, Field]
    | readonly [Field, Field, Field]
    | readonly [Field, Field, Field, Field]
    | readonly [Field, Field, Field, Field, Field],
) => ({
  type: 9 as const,
  data: { custom_id: id, title: cut(title, 45), components: [...fields] },
});

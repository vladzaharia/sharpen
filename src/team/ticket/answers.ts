/** What one player sees after a press on the ticket, when the ticket itself cannot say it. */
import { captainWords, NOTE_TIMING_CHOICES, ordinal } from "../../copy";
import {
  alert,
  type Buttons,
  F,
  type Fact,
  fact,
  form,
  line,
  list,
  name,
  only,
  press,
  row,
  sentence,
  text,
  view,
} from "../../discord/parts";
import { type EmojiName, textEmoji } from "../../emojis";
import { outgoing, PICTURE_FILE } from "../../pictures/spec";
import type { Message, MessageRows } from "../../protocol";
import type { CardGame } from "../card";
import { gameDay, gameWords, kitFact, type TicketGame } from "./week";

const NTH = "first second third fourth fifth sixth seventh eighth ninth tenth";
const nth = (place: number) => NTH.split(" ")[place - 1] ?? ordinal(place);

type Day = Pick<CardGame, "starts_at" | "time_zone">;

export const waitlisted = (
  game: Day,
  place: number,
  leave: string,
  /** Said to a goalie: who is in net. */
  nets?: { max: number; names: string[] },
) =>
  only(
    sentence({
      mark: "waitlist",
      say: nets
        ? `${captainWords.netsFull(nets.max)}. You are ${nth(place)} on the waitlist`
        : `You are ${nth(place)} on the waitlist for ${gameDay(game)}`,
      note: nets
        ? captainWords.haveNets(
            list(nets.names),
            nets.names.length,
            gameDay(game),
          )
        : "If a spot opens it is yours, and you get a message",
      buttons: [press("leavelist", leave)],
    }),
  );

type Choice = { id: string; label: string };

/** In for two games of one evening: keeping either one, or neither, answers Out for the rest in the same press. */
export const clashView = (
  day: string,
  [first, second]: readonly [Choice, Choice],
  neither: string,
  otherClub: boolean,
) =>
  view({
    body: [
      text(`### 2 games on ${day}. Which one do you play?`),
      ...(otherClub
        ? [text(fact("answer_out", "", "The other club gets your Out with it"))]
        : []),
      row([
        press("in", first.id, { label: first.label, look: "main" }),
        press("in", second.id, { label: second.label, look: "plain" }),
        press("out", neither, { label: "Neither" }),
      ]),
    ],
    ways: [press("next", "tm:me:-:next")],
  });

/** Out or Maybe from a player others wait for, or whose place in the lines is out. */
export const giveUp = (
  say: string,
  /** What they leave behind, each part only if true. */
  left: { mates: readonly string[]; beer: boolean; next: string | undefined },
  to: { leave: string; stay: string },
) => {
  const mates = left.mates.map((one) => name(one.split(" ")[0] || one));
  const theirs = [
    mates.length
      ? `${mates.length < 2 ? mates[0] : `${mates.slice(0, -1).join(", ")} and ${mates.at(-1)}`} ${mates.length === 1 ? "is" : "are"} on it with you`
      : "",
    left.beer ? (mates.length ? "and beer is on you" : "Beer is on you") : "",
  ]
    .filter(Boolean)
    .join(", ");
  const note = [theirs, left.next && `${name(left.next)} gets it at once`]
    .filter(Boolean)
    .join(". ");
  return only(
    sentence({
      say,
      note: note || undefined,
      buttons: [press("leave", to.leave), press("stay", to.stay)],
    }),
  );
};

const SAID: Record<string, string> = {
  in: "You are in",
  maybe: "You are a maybe",
  out: "You are out",
};
const SIGN: Record<string, EmojiName> = {
  in: "answer_in",
  maybe: "answer_maybe",
  out: "answer_out",
};
/** The answer and the kit above an offer, whose two buttons are the only ones. */
export const answered = (
  game: TicketGame,
  status: string,
  place: number | null | undefined,
  ways: Buttons,
): Message => {
  const kit = kitFact(game);
  const said = `${textEmoji(place ? "waitlist" : (SIGN[status] ?? "answer_in"))} **${place ? `You are ${nth(place)} on the waitlist` : SAID[status]}: ${gameWords(game)}**`;
  // Not a builder's message: the offer is put between the words and the ways to the other pages.
  return {
    flags: 1 << 15,
    components: [text(kit ? `${said}\n${kit[2]}` : said), line, row(ways)],
    allowed_mentions: { parse: [] },
  };
};
export type Mine = {
  status: string;
  late: boolean;
  lateMinutes: number | null;
  leavesEarly: boolean;
  note: string;
  /** Where they stand on the waitlist, when every spot was taken. */
  place?: number | null;
};
/** The player's line or pair, once the lines are out, and who else is on it. */
export type Line = { number: number; pair: boolean; with: readonly string[] };
const LINE_EMOJI = ["line_1", "line_2", "line_3", "line_4"] as const;
const PAIR_EMOJI = ["pair_1", "pair_2", "pair_3"] as const;
export const lineFact = ({
  number,
  pair,
  with: mates,
}: Line): Exclude<Fact, string> | false => {
  const emoji = (pair ? PAIR_EMOJI : LINE_EMOJI)[number - 1];
  return (
    !!emoji &&
    mates.length > 0 && [
      emoji,
      `${pair ? "Pair" : "Line"} ${number}`,
      `with ${list(mates.map(name))}`,
    ]
  );
};

export const moreView = (
  game: TicketGame,
  mine: Mine | null,
  {
    line,
    duties = [],
    guide,
    rows = [],
    ways,
    noted = true,
  }: {
    line?: Line;
    duties?: readonly (readonly [EmojiName, string])[];
    /** The rink guide's control, where the club has one. */
    guide?: string;
    /** What the drawing has no place for on More: they stand as its last rows. */
    rows?: MessageRows;
    /** Next, Calendar, Training, Everything. */
    ways: Buttons;
    /** A note is an answer: after the puck drop none is taken. */
    noted?: boolean;
  },
) => {
  const facts: (Fact | false)[] = [
    !!line && lineFact(line),
    ...duties.map(([emoji, words]): Fact => [emoji, "", words]),
    kitFact(game),
    !!mine?.late && [
      "answer_late",
      "",
      mine.lateMinutes ? `${mine.lateMinutes} minutes late` : "Running late",
    ],
    !!mine?.leavesEarly && ["answer_early", "", "Leaving early"],
    !!mine?.note && ["note", "Your note", name(mine.note)],
  ];
  const words = facts
    .filter((one): one is Fact => !!one)
    .map((one) => (typeof one === "string" ? one : fact(...one)))
    .join("\n");
  const note = press("note", `tm:game:${game.id}:note`, {
    label: mine?.note ? "Change your note" : "Add a note",
  });
  const link = guide ? press("guide", guide) : undefined;
  return view({
    body: [
      text(
        `### ${mine?.place ? `You are ${nth(mine.place)} on the waitlist` : mine ? SAID[mine.status] : "You have not answered"}: ${gameWords(game)}`,
      ),
      ...(words ? [text(words)] : []),
      ...(noted
        ? [row(link ? [note, link] : [note])]
        : link
          ? [row([link])]
          : []),
      ...rows,
    ],
    ways,
  });
};

export const noteForm = (
  id: string,
  mine: { status?: string; timing?: string; note?: string } | null,
) => {
  const choose = (
    field: string,
    label: string,
    options: readonly (readonly [string, string])[],
    now: string,
  ) =>
    F.choose(
      field,
      label,
      options.map(([value, words]) => ({
        value,
        label: words,
        on: value === now,
      })),
    );
  return form(id, mine?.note ? "Change your note" : "Add a note", [
    choose(
      "answer",
      "Your answer",
      [
        ["in", "In"],
        ["maybe", "Maybe"],
        ["out", "Out"],
      ],
      mine?.status ?? "in",
    ),
    choose("timing", "Timing", NOTE_TIMING_CHOICES, mine?.timing ?? "on_time"),
    {
      ...F.write("note", "Note", { max: 60, value: mine?.note ?? "" }),
      description: "Everyone who can read the team channel sees it",
    },
  ]);
};

/** To the Captain: the ticket was deleted a second time and does not come back by itself. */
export const deletedTwice = (game: Day, counted: string, again: string) =>
  alert({
    say: `The ticket for ${gameDay(game).split(" ")[0]} was deleted again. It stays away`,
    facts: [
      ...(counted ? ([["answer_in", "Still counted", counted]] as const) : []),
      ["next", "Still open", "answers in /next and in every reminder"],
    ],
    buttons: [press("post", again)],
  });

/** A ticket pressed is answered with the ticket as it is now. No picture can be sent along, so the one it carries stays. */
export function redrawn(message: Message, pressed: unknown): Message {
  type Gallery = {
    type: number;
    items?: { media?: { url?: string }; description?: string }[];
  };
  const picture = (of: unknown) =>
    (of as { components?: Gallery[] })?.components?.find(
      (part) => part.type === 12,
    )?.items?.[0];
  const seen = picture(pressed);
  // A picture that says another time or rink than the words would mislead: the settled edit brings the new one.
  const now = picture(message)?.description;
  const stale = !!seen?.description && !!now && seen.description !== now;
  const url =
    !stale && seen?.media?.url?.startsWith("https://")
      ? seen.media.url
      : undefined;
  const { attachments: _none, ...sent } = outgoing(
    message,
    !!url,
  ) as Message & {
    attachments?: unknown;
  };
  return {
    ...sent,
    components: (sent.components ?? []).map((part) =>
      url && part.type === 12
        ? {
            ...part,
            items: part.items.map((item) =>
              item.media.url === `attachment://${PICTURE_FILE}`
                ? { ...item, media: { url } }
                : item,
            ),
          }
        : part,
    ),
  } as Message;
}

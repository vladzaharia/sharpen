import { counted } from "./copy";
import { dayLabel } from "./core/game-clock";
import {
  type Buttons,
  F,
  form,
  jobs,
  line,
  name,
  only,
  press,
  row,
  sentence,
  text,
  ticket,
} from "./discord/parts";
import { escapeText } from "./discord-layout";
import { modalValue, privateMessage } from "./discord-ui";
import { hollowSize } from "./emojis";
import { bookable, HOLLOW_CATALOG, type HollowStock } from "./hollows";
import type { Interaction, Message } from "./protocol";
import { hollowFact, hollowMark } from "./sharpening/words";

const SEEN = "Sharpeners see it";
const PAGE = 7;

type RequestEntry = {
  user_id: string;
  hollow_id: string;
  note: string;
  created_at: number;
};
/** What a player asked for, each with the way to take it back. */
export function myRequests(
  requests: readonly RequestEntry[],
  zone: string,
  page = 0,
): Message {
  const browse = press("browse", "hollows:browse");
  const ask = press("askhollow", "hollows:request");
  if (!requests.length)
    return only(sentence({ say: "No requests yet", buttons: [ask, browse] }));
  const pages = Math.ceil(requests.length / PAGE);
  const at = Math.max(0, Math.min(page, pages - 1));
  const turn = (to: number) => `hollows:mine:${to}`;
  return only(
    jobs({
      say: `You asked for ${counted(requests.length, "hollow")}`,
      items: requests.slice(at * PAGE, (at + 1) * PAGE).map((one) => {
        const [first = "", ...more] = one.note.split("\n");
        const session = /^For (.+)$/.exec(first)?.[1];
        const note = session ? more.join("\n") : one.note;
        const [, ...date] = dayLabel(
          one.created_at / 1000,
          Date.now() / 1000,
          zone,
        ).split(" ");
        return {
          say: `${hollowFact(one.hollow_id)}${session ? ` for ${escapeText(session)}` : ""}`,
          note: [note && escapeText(note), `Requested ${date.join(" ")}`]
            .filter(Boolean)
            .join("\n"),
          button: press("withdraw", `hollows:withdraw:${one.hollow_id}`),
        };
      }),
      buttons: [
        ask,
        browse,
        ...(at > 0 ? [press("newer", turn(at - 1))] : []),
        ...(at < pages - 1 ? [press("older", turn(at + 1))] : []),
      ] as unknown as Buttons,
    }),
  );
}

/** The form behind "Request a hollow". `days`: the sessions it can be wanted for. */
export function requestForm(
  stock: readonly HollowStock[],
  days: readonly string[],
  /** The server a direct message speaks for; its ids route from there. */
  dm?: string,
) {
  const hollows = HOLLOW_CATALOG.filter(
    (one) => !stock.some((ring) => ring.id === one.id && bookable(ring)),
  );
  if (!hollows.length)
    return privateMessage(
      sentence({
        say: "Every hollow is here to pick from",
        buttons: [
          press("browse", dm ? `sharpen:dm:${dm}:-:browse` : "hollows:browse"),
          press(
            "sessions",
            dm ? `sharpen:dm:${dm}:-:sessions` : "sharpen:upcoming",
          ),
        ],
      }),
    );
  const hollow = F.select(
    "hollow",
    "Hollow",
    hollows.map((one) => ({ label: hollowSize(one.id), value: one.id })),
  );
  const note = F.write("note", "Note", { long: true, max: 300, about: SEEN });
  return form(
    dm ? `sharpen:dm:${dm}:-:request-submit` : "hollows:request-submit",
    "Request a hollow",
    days.length
      ? [
          hollow,
          F.select(
            "session",
            "For a session",
            days.map((day) => ({ label: day, value: day })),
            false,
            "Any session",
          ),
          note,
        ]
      : [hollow, note],
  );
}
/** The request as it is kept: the session it is for, then the player's own words. */
export const requestNote = (i: Interaction) =>
  [
    modalValue(i, "session")?.values?.[0]?.replace(/^/, "For ").slice(0, 28),
    modalValue(i, "note")?.value,
  ]
    .filter(Boolean)
    .join("\n");

/** The question behind "Dismiss": why, in a few words, or nothing. */
export const dismissForm = (id: string, hollow: string, player: string) =>
  form(id, `Dismiss ${hollowSize(hollow)}`, [
    F.say(`**${name(player)}** asked for ${hollowSize(hollow)}`),
    F.write("reason", "Reason", { max: 200, about: "The player sees it" }),
  ]);
export const dismissReason = (i: Interaction) =>
  modalValue(i, "reason")?.value?.trim() || undefined;

/** Six to a page keeps a message within what Discord carries. */
const ANSWERED = 6;

/** What players asked for, the newest first, each with its answer, for a sharpener. */
export function requestsMessage(
  requests: readonly (RequestEntry & { name: string })[],
  page = 0,
): Message {
  const rings = press("rings", "hollows:rings:all");
  if (!requests.length)
    return only(ticket({ say: "No hollow requests", above: [row([rings])] }));
  const pages = Math.ceil(requests.length / ANSWERED);
  const at = Math.max(0, Math.min(page, pages - 1));
  const [first] = requests;
  const one = requests.every((r) => r.hollow_id === first?.hollow_id);
  const turn = (to: number) => `hollows:review-page:${to}`;
  return only(
    ticket({
      say: one
        ? `${requests.length} ${requests.length === 1 ? "person wants" : "people want"} ${hollowSize(first?.hollow_id ?? "")}`
        : counted(requests.length, "hollow request"),
      above: [
        ...requests
          .slice(at * ANSWERED, (at + 1) * ANSWERED)
          .flatMap((r, n) => {
            const [head = "", ...more] = r.note.split("\n");
            const session = /^For (.+)$/.exec(head)?.[1];
            const note = session ? more.join("\n") : r.note;
            const answer = `${r.user_id}:${r.hollow_id}:${r.created_at}`;
            return [
              ...(n ? [line] : []),
              text(
                [
                  `${hollowMark(r.hollow_id)} **${name(r.name)}** ${hollowSize(r.hollow_id)}${session ? ` for ${escapeText(session)}` : ", any session"}`,
                  note && escapeText(note),
                ]
                  .filter(Boolean)
                  .join("\n"),
              ),
              row([
                press("askdone", `hollows:done:${answer}`),
                press("askno", `hollows:dismiss:${answer}`),
              ]),
            ];
          }),
        line,
        row([
          rings,
          ...(at > 0 ? [press("newer", turn(at - 1))] : []),
          ...(at < pages - 1 ? [press("older", turn(at + 1))] : []),
        ] as unknown as Buttons),
      ],
    }),
  );
}

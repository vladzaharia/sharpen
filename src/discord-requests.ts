import { ActionRowBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import { counted } from "./copy";
import { dayLabel } from "./core/game-clock";
import {
  type Buttons,
  F,
  form,
  jobs,
  only,
  press,
  sentence,
} from "./discord/parts";
import { escapeMarkdown, escapeText, richMessage } from "./discord-layout";
import { modalValue, privateMessage } from "./discord-ui";
import { hollowRingEmoji, hollowSize, hollowWords } from "./emojis";
import {
  bookable,
  HOLLOW_CATALOG,
  type HollowStock,
  hollowImage,
  hollowLabel,
} from "./hollows";
import type { Interaction, Message, MessageRows } from "./protocol";
import { hollowFact } from "./sharpening/words";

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
) {
  const hollows = HOLLOW_CATALOG.filter(
    (one) => !stock.some((ring) => ring.id === one.id && bookable(ring)),
  );
  if (!hollows.length)
    return privateMessage(
      sentence({
        say: "Every hollow is here to pick from",
        buttons: [
          press("browse", "hollows:browse"),
          press("sessions", "sharpen:upcoming"),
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
    "hollows:request-submit",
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

/** The requests of one hollow, for whoever answers them. */
export function requestsMessage(
  requests: RequestEntry[],
  selected?: string,
  page = 0,
): Message {
  const ids = [...new Set(requests.map((r) => r.hollow_id))];
  const hollow = ids.includes(selected ?? "") ? selected : ids[0];
  const entries = requests.filter((r) => r.hollow_id === hollow);
  const pages = Math.max(1, Math.ceil(entries.length / 5));
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  const rows: MessageRows = [];
  if (ids.length)
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>()
        .addComponents(
          new StringSelectMenuBuilder()
            .setCustomId("hollows:review")
            .setPlaceholder("Choose a hollow")
            .addOptions(
              ids.map((id) => ({
                label: hollowLabel(id),
                emoji: hollowRingEmoji(id),
                value: id,
                default: hollow === id,
              })),
            ),
        )
        .toJSON(),
    );
  const actions: MessageRows[number] = { type: 1, components: [] };
  if (hollow && pages > 1)
    actions.components.push(
      {
        type: 2,
        style: 2,
        label: "Previous",
        custom_id: `hollows:review-page:${hollow}:${Math.max(0, currentPage - 1)}`,
        disabled: currentPage === 0,
      },
      {
        type: 2,
        style: 2,
        label: "Next",
        custom_id: `hollows:review-page:${hollow}:${currentPage + 1}`,
        disabled: currentPage + 1 === pages,
      },
    );
  actions.components.push({
    type: 2,
    style: 2,
    label: "Manage rings",
    custom_id: "hollows:manage",
  });
  rows.push(actions);
  const lines = hollow
    ? [
        `${hollowWords(hollow)} · ${counted(entries.length, "request")}${pages > 1 ? ` · page ${currentPage + 1} of ${pages}` : ""}`,
        ...entries
          .slice(currentPage * 5, currentPage * 5 + 5)
          .map(
            (r) =>
              `<@${r.user_id}> · Requested <t:${Math.floor(r.created_at / 1000)}:d>${r.note ? `\n${escapeText(r.note)}` : ""}`,
          ),
      ]
    : ["No requests yet."];
  return richMessage(
    "Hollow requests",
    lines,
    rows,
    hollow
      ? [{ url: hollowImage(hollow), description: hollowLabel(hollow) }]
      : [],
  );
}

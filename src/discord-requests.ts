import { ActionRowBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import { richMessage } from "./discord-layout";
import { hollowRingEmoji, textEmoji, textHollowEmoji } from "./emojis";
import { hollowImage, hollowLabel } from "./hollows";
import type { Message, MessageRows } from "./protocol";

type RequestEntry = {
  user_id: string;
  hollow_id: string;
  note: string;
  created_at: number;
};
export function requestsMessage(
  requests: RequestEntry[],
  review = false,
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
            .setCustomId(review ? "hollows:review" : "hollows:my-request")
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
  if (!review && hollow)
    actions.components.push({
      type: 2,
      style: 2,
      label: "Withdraw Request",
      custom_id: `hollows:withdraw:${hollow}`,
    });
  if (review && hollow && pages > 1)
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
  actions.components.push(
    review
      ? {
          type: 2,
          style: 2,
          label: "Manage Rings",
          custom_id: "hollows:manage",
        }
      : {
          type: 2,
          style: 1,
          label: "Request a Hollow",
          custom_id: "hollows:request",
        },
  );
  rows.push(actions);
  const escapeNote = (value: string) =>
    value.replace(/[\\`*_~|<>[\]()]/g, "\\$&");
  const lines = hollow
    ? [
        `${textHollowEmoji(hollow)}${review ? ` · ${entries.length} requests${pages > 1 ? ` · ${currentPage + 1}/${pages}` : ""}` : ""}`,
        ...entries
          .slice(currentPage * 5, currentPage * 5 + 5)
          .map(
            (r) =>
              `${review ? `<@${r.user_id}> · ` : ""}<t:${Math.floor(r.created_at / 1000)}:d>${r.note ? `\n${escapeNote(r.note)}` : ""}`,
          ),
      ]
    : ["No requests yet."];
  return richMessage(
    `${textEmoji("request")} ${review ? "Hollow requests" : "My hollow requests"}`,
    lines,
    rows,
    hollow
      ? [{ url: hollowImage(hollow), description: hollowLabel(hollow) }]
      : [],
  );
}

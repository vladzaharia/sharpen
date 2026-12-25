/** The one message of a request to join, in the Captains' thread. */
import {
  JOIN_ACCEPT,
  JOIN_ENDED,
  JOIN_NOT_ACCEPTED,
  joinAsks,
  OPEN_SHARPEN,
} from "../copy";
import type { Core, PostKind } from "../core/module";
import { escapeMarkdown, richMessage, webUrl } from "../discord-layout";
import { askerFace, findJoin, JOIN_DAYS, joinHeld } from "./join-requests";

export const JOIN_POST = "join-ask";

export function joinMessage(core: Core, id: string) {
  const row = findJoin(core.storage.sql, id);
  if (!row || (row.state === "asked" && joinHeld(core, row))) return null;
  const who = askerFace(core.storage.sql, row.person_id);
  const open = row.state === "asked";
  return richMessage(
    joinAsks(escapeMarkdown(who.name)),
    row.state === "asked" ? [] : [JOIN_ENDED[row.state]],
    open
      ? [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 3,
                label: JOIN_ACCEPT,
                custom_id: `tm:join:${id}:accept`,
              },
              {
                type: 2,
                style: 2,
                label: JOIN_NOT_ACCEPTED,
                custom_id: `tm:join:${id}:decline`,
              },
            ],
          },
        ]
      : [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 5,
                label: OPEN_SHARPEN,
                url: webUrl("/gameday"),
              },
            ],
          },
        ],
  );
}

const idOf = (post: { id: string }) => post.id.slice("join:".length);

export const joinPost: PostKind = {
  ring: () => "captain.today",
  startsAt: () => undefined,
  render: (core, post) => joinMessage(core, idOf(post)),
  phase(core, post) {
    const row = findJoin(core.storage.sql, idOf(post));
    return row ? `${row.state}:${row.asked_at + JOIN_DAYS}` : "gone";
  },
  edges: () => [],
  mentions: () => ({ parse: [] }),
};

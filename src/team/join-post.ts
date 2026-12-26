/** The one message of a request to join, in the Captains' thread. */
import { JOIN_ENDED } from "../copy";
import { clock, dayAndTime } from "../core/game-clock";
import type { Core, PostKind } from "../core/module";
import { alert, press } from "../discord/parts";
import { escapeMarkdown, webUrl } from "../discord-layout";
import { DEFAULT_TIMEZONE } from "../zones";
import { askerFace, findJoin, JOIN_DAYS, joinHeld } from "./join-requests";
import { settingsOf } from "./posts";

export const JOIN_POST = "join-ask";

const asked = (core: Core, at: number) =>
  dayAndTime(
    at,
    Date.now() / 1000,
    settingsOf(core)?.timeZone ?? DEFAULT_TIMEZONE,
    "context",
  );

export function joinMessage(core: Core, id: string) {
  const sql = core.storage.sql;
  const row = findJoin(sql, id);
  if (!row || (row.state === "asked" && joinHeld(core, row))) return null;
  const name = (personId: string) =>
    escapeMarkdown(askerFace(sql, personId).name);
  const who = name(row.person_id);
  const first = askerFace(sql, row.person_id).name.split(" ")[0] ?? "";
  if (row.state === "asked")
    return alert({
      say: `Does ${who} join?`,
      note: `Asked ${asked(core, row.asked_at)}`,
      buttons: [
        press("accept", `tm:join:${id}:accept`, {
          label: `Let ${first} in`.slice(0, 80),
        }),
        press("decline", `tm:join:${id}:decline`, { label: "Say no" }),
      ],
    });
  const answer = sql
    .exec<{ by: string | null; at: number | null }>(
      "SELECT answered_by AS by, answered_at AS at FROM join_requests WHERE id = ?",
      id,
    )
    .toArray()[0];
  return alert({
    say: `${who} asked to join`,
    note: answer?.by
      ? `${JOIN_ENDED[row.state]}. ${name(answer.by)} answered ${clock(answer.at ?? 0, settingsOf(core)?.timeZone ?? DEFAULT_TIMEZONE)}`
      : JOIN_ENDED[row.state],
    buttons: [press("rally", webUrl("/apps/gameday"))],
  });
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

/** "I know a goalie" and "I know a skater": a name and a way to reach them, for the Captain and the Alternates alone. */

import { LATE_CHOICES, ON_TIME } from "../../copy";
import { enqueueNotice } from "../../core/delivery";
import type { Core } from "../../core/module";
import {
  alert,
  F,
  type Fact,
  form,
  name,
  press,
  type Rows,
} from "../../discord/parts";
import { forServer } from "../../discord-layout";
import type { Ca } from "../alerts";
import type { CardGame } from "../card";
import { cardPostId } from "../card-post";

export type Knows = "goalie" | "skater";

const first = (one: Ca) => one.name.split(" ")[0] || one.name;
const listed = (names: string[]) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/** The Captain goes first: theirs is the name the form asks on behalf of. */
const inOrder = (cas: Ca[]) =>
  [...cas].sort((a, b) =>
    a.rank === b.rank ? 0 : a.rank === "captain" ? -1 : 1,
  );
/** A first name as a message writes it. A form and a button take it as it is. */
const written = (one: Ca) => name(first(one));
/** The first name a player is told: the Captain's, else an Alternate's. */
export const captainName = (cas: Ca[]) => {
  const [captain] = inOrder(cas);
  return captain && first(captain);
};
/** "Kim and Nik", by first name. */
export const captainNames = (cas: Ca[]) => listed(inOrder(cas).map(written));

export function knowForm(id: string, kind: Knows, cas: Ca[]) {
  const [captain] = inOrder(cas);
  return form(id, `I know a ${kind}`, [
    F.person("who", "Someone on this server"),
    F.write("name", "Or a name", { max: 40, hint: "Name" }),
    F.write("reach", `How ${captain ? first(captain) : "they"} reaches them`, {
      max: 80,
      hint: "Phone or Discord name",
      about: `Only ${listed(inOrder(cas).map(first))} ${cas.length === 1 ? "sees" : "see"} it`,
    }),
  ]);
}

/** The way from a private message down to the game's ticket, once it is posted. */
export function wayDown(core: Core, gameId: string): Rows {
  const card = core.storage.sql
    .exec<{ channel_id: string; message_id: string | null }>(
      "SELECT channel_id, message_id FROM posts WHERE id = ?",
      cardPostId(gameId),
    )
    .toArray()[0];
  const guildId = core.storage.kv.get<string>("guild-id");
  if (!guildId) return [] as unknown as Rows;
  const posted = card?.message_id;
  return [
    [
      press(
        "down",
        `https://discord.com/channels/${guildId}${posted ? `/${card.channel_id}/${posted}` : ""}`,
        { label: posted ? "Open the game" : "Open the server" },
      ),
    ],
  ];
}

/** One line about a game to each of these Captains and Alternates. An `id` that still waits takes the newer words. */
export function tellCaptains(
  core: Core,
  game: CardGame,
  cas: Ca[],
  id: string,
  say: string,
  facts: Fact[] = [],
) {
  if (!cas.length) return;
  const message = forServer(core.storage, () =>
    alert({
      say: `${name(game.team_name)}: ${say}`,
      facts,
      buttons: wayDown(core, game.id),
    }),
  );
  for (const ca of cas)
    enqueueNotice(core.storage, {
      id: `${id}:${ca.discordId}`,
      userId: ca.discordId,
      message,
      ring: "captain.question",
      startsAt: game.starts_at,
      module: "team",
      replace: true,
    });
}

const lateWords = (minutes: number) =>
  minutes >= 30 ? "30 minutes or more" : `${minutes} minutes`;

/** "How late?", with who sees the answer said under it. */
export function lateForm(
  id: string,
  title: string,
  /** How they are late already, with or without a number. */
  late: { minutes: number | null } | null,
  cas: Ca[],
) {
  const [captain] = inOrder(cas);
  return form(id, title, [
    F.choose(
      "minutes",
      "How late?",
      [
        ...LATE_CHOICES.map((one) => ({
          value: String(one),
          label: lateWords(one),
          on: one === (late?.minutes || 20),
        })),
        // Whoever is late already can take it back here, from a direct message too.
        ...(late ? [{ value: "0", label: ON_TIME }] : []),
      ],
      captain
        ? `Everyone who can read the team's channel sees it, and ${first(captain)} gets a message`
        : "Everyone who can read the team's channel sees it",
    ),
  ]);
}

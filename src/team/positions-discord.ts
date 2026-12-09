import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import { POSITION_NAMES, RANK_WORDS } from "../copy";
import { richMessage } from "../discord-layout";
import { profileMessage } from "../discord-profiles";
import { modalValue, privateReply } from "../discord-ui";
import { componentEmoji, positionEmoji } from "../emojis";
import { InputError } from "../errors";
import { Profiles } from "../profiles";
import type { MessageRows } from "../protocol";
import type { TeamContext } from "./discord";
import { dmRows } from "./dm";
import {
  POSITIONS,
  type Position,
  personOf,
  type Ranking,
  readRanking,
  saveRanking,
} from "./positions";
import { positionsButton, positionsLine, teamProfileSection } from "./profile";

/** The four chosen ranks as one id segment, so an error can reopen the modal with what was submitted. */
const encode = (ranking: Ranking) =>
  POSITIONS.map((p) => ranking[p] ?? "n").join("");
function decode(code: string): Ranking | null {
  if (!/^[1-4n]{4}$/.test(code)) return null;
  return Object.fromEntries(
    POSITIONS.map((p, at) => [p, code[at] === "n" ? null : Number(code[at])]),
  ) as Ranking;
}

export function positionsModal(customId: string, current: Ranking | null) {
  const selects = POSITIONS.map((position) =>
    new LabelBuilder()
      .setLabel(POSITION_NAMES[position])
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(position)
          .setRequired(true)
          .addOptions(
            ...RANK_WORDS.map((label, at) => ({
              label,
              value: String(at + 1),
              emoji: componentEmoji(positionEmoji(position, at > 0)),
              default: current?.[position] === at + 1,
            })),
            {
              label: "No",
              value: "no",
              default: Boolean(current) && current?.[position] === null,
            },
          ),
      ),
  );
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(customId)
      .setTitle("Positions")
      .addLabelComponents(...selects)
      .toJSON(),
  };
}

type Scope = { open: (code: string) => string; submit: string; dm: boolean };
const serverIds = (): Scope => ({
  open: (code) => `tm:me:${code}:ranks`,
  submit: "tm:me:-:ranks-submit",
  dm: false,
});
const dmIds = (guildId: string): Scope => ({
  open: (code) => `tm:dm:${guildId}:${code}:ranks`,
  submit: `tm:dm:${guildId}:-:ranks-submit`,
  dm: true,
});

function open(context: TeamContext, ids: Scope, code: string) {
  const sql = context.core.storage.sql;
  const person = personOf(sql, context.actor.id);
  const given = decode(code);
  return positionsModal(
    ids.submit,
    given ?? (person ? (readRanking(sql, person)?.ranking ?? null) : null),
  );
}

function submit(context: TeamContext, ids: Scope) {
  const { core, i, actor, access } = context;
  const sql = core.storage.sql;
  const picked = Object.fromEntries(
    POSITIONS.map((p) => [p, modalValue(i, p)?.values?.[0] ?? null]),
  ) as Record<Position, string | null>;
  const ranking = {} as Record<Position, string | number | null>;
  for (const p of POSITIONS) ranking[p] = picked[p] === "no" ? null : picked[p];
  const person = personOf(sql, actor.id);
  if (!person) throw new InputError("Profile not found.");
  try {
    saveRanking(sql, person, ranking, "self", actor.id);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const shown = Object.fromEntries(
      POSITIONS.map((p) => [
        p,
        picked[p] && picked[p] !== "no" ? Number(picked[p]) : null,
      ]),
    ) as Ranking;
    return privateReply(error.message, [
      {
        type: 1,
        components: [positionsButton(ids.open(encode(shown)))],
      },
    ] as MessageRows);
  }
  if (ids.dm)
    return {
      type: 7,
      data: richMessage(
        "Positions saved",
        [positionsLine(readRanking(sql, person)?.ranking ?? null)],
        [
          {
            type: 1,
            components: [positionsButton(ids.open("-"))],
          },
          ...dmRows(),
        ] as MessageRows,
      ),
    };
  return {
    type: 7,
    data: profileMessage(
      new Profiles(sql).read(actor.id),
      "",
      i.guild_id,
      access.sharpener,
      teamProfileSection(core, person),
    ),
  };
}

/** `tm:me:<code>:ranks` opens the modal and `tm:me:-:ranks-submit` saves it. */
export const meRanks = (context: TeamContext) =>
  open(context, serverIds(), context.target.subject);
export const meRanksSubmit = (context: TeamContext) =>
  submit(context, serverIds());

/** Direct-message `ranks` and `ranks-submit`; the subject carries the code. */
export const dmRanks = (context: TeamContext) =>
  open(
    context,
    dmIds(context.i.data?.custom_id?.split(":")[2] ?? ""),
    context.target.subject,
  );
export const dmRanksSubmit = (context: TeamContext) =>
  submit(context, dmIds(context.i.data?.custom_id?.split(":")[2] ?? ""));

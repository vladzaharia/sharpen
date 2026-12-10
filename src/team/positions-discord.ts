import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import {
  PLAYER_KIND_NAMES,
  POSITION_NAMES,
  RANK_WORDS,
  teamOffRefusal,
} from "../copy";
import { richMessage } from "../discord-layout";
import { profileMessage } from "../discord-profiles";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { InputError } from "../errors";
import { Profiles } from "../profiles";
import type { MessageRows } from "../protocol";
import { type TeamContext, teamBroken, teamOn } from "./discord";
import { dmRows } from "./dm";
import {
  PLAYER_KINDS,
  type PlayerKind,
  personOf,
  playerKind,
  positionsPerson,
  type Ranking,
  readPositions,
  SKATER_POSITIONS,
  type SkaterPosition,
  savePositions,
} from "./positions";
import { positionsButton, positionsLine, teamProfileSection } from "./profile";

/** The three chosen ranks as one id segment, so an error can reopen the modal with what was submitted. */
const encode = (ranking: Ranking) =>
  SKATER_POSITIONS.map((p) => ranking[p] ?? "n").join("");
function decode(code: string): Ranking | null {
  if (!/^[1-3n]{3}$/.test(code)) return null;
  return Object.fromEntries(
    SKATER_POSITIONS.map((p, at) => [
      p,
      code[at] === "n" ? null : Number(code[at]),
    ]),
  ) as Ranking;
}

/** A Skater's ranking: one select per skating position. */
export function positionsModal(customId: string, current: Ranking | null) {
  const selects = SKATER_POSITIONS.map((position) =>
    new LabelBuilder()
      .setLabel(POSITION_NAMES[position])
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(position)
          .setRequired(true)
          .addOptions(
            ...RANK_WORDS.slice(0, SKATER_POSITIONS.length).map(
              (label, at) => ({
                label,
                value: String(at + 1),
                default: current?.[position] === at + 1,
              }),
            ),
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
      .setTitle(PLAYER_KIND_NAMES.skater)
      .addLabelComponents(...selects)
      .toJSON(),
  };
}

type Scope = {
  open: (code: string) => string;
  kind: (kind: PlayerKind) => string;
  submit: string;
  dm: boolean;
};
const serverIds = (): Scope => ({
  open: (code) => `tm:me:${code}:ranks`,
  kind: (kind) => `tm:me:-:ranks-${kind}`,
  submit: "tm:me:-:ranks-submit",
  dm: false,
});
const dmIds = (guildId: string): Scope => ({
  open: (code) => `tm:dm:${guildId}:${code}:ranks`,
  kind: (kind) => `tm:dm:${guildId}:-:ranks-${kind}`,
  submit: `tm:dm:${guildId}:-:ranks-submit`,
  dm: true,
});

/** Skater or Goalie first; the one already chosen is highlighted. */
function kindRow(ids: Scope, current: PlayerKind | null) {
  return {
    type: 1,
    components: PLAYER_KINDS.map((kind) => ({
      type: 2,
      style: kind === current ? 1 : 2,
      label: PLAYER_KIND_NAMES[kind],
      custom_id: ids.kind(kind),
    })),
  };
}

/** Positions: Skater or Goalie. A code (an error reopening it) goes straight back to the Skater ranking. */
function open(context: TeamContext, ids: Scope, code: string) {
  const sql = context.core.storage.sql;
  const given = decode(code);
  if (given) return positionsModal(ids.submit, given);
  const person = personOf(sql, context.actor.id);
  const kind = person ? playerKind(sql, person, null) : null;
  const message = richMessage(
    "Positions",
    [person ? positionsLine(sql, person, null) : "No positions set"],
    [kindRow(ids, kind), ...(ids.dm ? dmRows() : [])] as MessageRows,
  );
  return ids.dm ? { type: 7, data: message } : privateMessage(message);
}

/** Skater opens the ranking. */
function skater(context: TeamContext, ids: Scope) {
  const sql = context.core.storage.sql;
  const person = personOf(sql, context.actor.id);
  const saved = person ? readPositions(sql, person) : null;
  return positionsModal(ids.submit, saved?.ranking ?? null);
}

function saved(context: TeamContext, ids: Scope, person: string) {
  const { core, i, actor, access } = context;
  const sql = core.storage.sql;
  if (ids.dm)
    return {
      type: 7,
      data: richMessage("Positions saved", [positionsLine(sql, person, null)], [
        {
          type: 1,
          components: [positionsButton(ids.open("-"))],
        },
        ...dmRows(),
      ] as MessageRows),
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

const gate = (context: TeamContext) =>
  positionsPerson(context.core.storage.sql, {
    off: teamOn(context.core) ? null : teamOffRefusal(teamBroken(context.core)),
    actorId: context.actor.id,
  });

/** Goalie is one step: saved at once, with the ranking cleared. */
function goalie(context: TeamContext, ids: Scope) {
  const person = gate(context);
  savePositions(
    context.core.storage.sql,
    person,
    { kind: "goalie" },
    "self",
    context.actor.id,
  );
  return saved(context, ids, person);
}

function submit(context: TeamContext, ids: Scope) {
  const { core, i, actor } = context;
  const sql = core.storage.sql;
  const picked = Object.fromEntries(
    SKATER_POSITIONS.map((p) => [p, modalValue(i, p)?.values?.[0] ?? null]),
  ) as Record<SkaterPosition, string | null>;
  const ranking = {} as Record<SkaterPosition, string | number | null>;
  for (const p of SKATER_POSITIONS)
    ranking[p] = picked[p] === "no" ? null : picked[p];
  const person = gate(context);
  try {
    savePositions(
      sql,
      person,
      { kind: "skater", ...ranking },
      "self",
      actor.id,
    );
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const shown = Object.fromEntries(
      SKATER_POSITIONS.map((p) => [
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
  return saved(context, ids, person);
}

/** `tm:me:<code>:ranks` opens the modal and `tm:me:-:ranks-submit` saves it. */
export const meRanks = (context: TeamContext) =>
  open(context, serverIds(), context.target.subject);
export const meRanksSubmit = (context: TeamContext) =>
  submit(context, serverIds());
export const meRanksSkater = (context: TeamContext) =>
  skater(context, serverIds());
export const meRanksGoalie = (context: TeamContext) =>
  goalie(context, serverIds());

/** Direct-message `ranks` and `ranks-submit`; the subject carries the code. */
export const dmRanks = (context: TeamContext) =>
  open(
    context,
    dmIds(context.i.data?.custom_id?.split(":")[2] ?? ""),
    context.target.subject,
  );
export const dmRanksSubmit = (context: TeamContext) =>
  submit(context, dmIds(context.i.data?.custom_id?.split(":")[2] ?? ""));
export const dmRanksSkater = (context: TeamContext) =>
  skater(context, dmIds(context.i.data?.custom_id?.split(":")[2] ?? ""));
export const dmRanksGoalie = (context: TeamContext) =>
  goalie(context, dmIds(context.i.data?.custom_id?.split(":")[2] ?? ""));

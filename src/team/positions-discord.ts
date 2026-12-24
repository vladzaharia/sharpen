import { POSITION_NAMES, teamOffRefusal } from "../copy";
import { runMutation } from "../core/ledger";
import { pick, text, view } from "../discord/parts";
import { answerTo, idOf, subjectOf, under } from "../discord/views/private";
import { modalValue, privateReply } from "../discord-ui";
import { positionEmoji } from "../emojis";
import { InputError } from "../errors";
import { positionsRow } from "./card";
import { type TeamContext, teamBroken, teamOn } from "./discord-controls";
import {
  type Position,
  personOf,
  playerKind,
  positionsPerson,
  rankedPositions,
  SKATER_POSITIONS,
  savePositions,
  skaterPositions,
} from "./positions";

type Slot = Position | null;

/** The saved choices, first first: the goal alone, or the skating positions in order. */
function choices(context: TeamContext, person: string): Position[] {
  const sql = context.core.storage.sql;
  return rankedPositions(
    playerKind(sql, person, null),
    skaterPositions(sql, person, null),
  ).map((one) => one.position);
}

const WORDS = ["First", "Second", "Third"] as const;

/** The first line: "You play wing, then center". */
const played = (mine: readonly Position[]) =>
  mine.length
    ? `You play ${mine
        .map((position) =>
          position === "G" ? "in goal" : POSITION_NAMES[position].toLowerCase(),
        )
        .join(", then ")}`
    : "No positions set";

/** A list for each choice, starting on the saved one. A goalie has the first alone. */
function positionsView(
  context: TeamContext,
  person: string | null,
  done?: string,
) {
  const mine = person ? choices(context, person) : [];
  const lists = mine[0] === "G" ? 1 : WORDS.length;
  return view({
    ...(done && { done }),
    body: [
      text(
        `### ${played(mine)}${mine.length ? "\nYour Captains see it when they set the lines" : ""}`,
      ),
      ...WORDS.slice(0, lists).map((word, at) => {
        const slot: Slot = mine[at] ?? null;
        const offered: Slot[] = at
          ? [...SKATER_POSITIONS, null]
          : [...SKATER_POSITIONS, "G"];
        return pick(
          idOf(context, "ranks-pick", String(at + 1)),
          `${word} choice`,
          offered.map((position) => ({
            label: `${word} choice: ${position ? POSITION_NAMES[position].toLowerCase() : "none"}`,
            value: position ?? "none",
            ...(position && { emoji: positionEmoji(position) }),
          })),
          // Before anything is saved no list claims a "none" the player never chose.
          mine.length ? (slot ?? "none") : undefined,
        );
      }),
    ],
    ways: under(context, "everything"),
  });
}

const show = (context: TeamContext, person: string | null, done?: string) =>
  answerTo(context, positionsView(context, person, done));

/** `ranks`: the positions, in a server and in a direct message. */
export const openRanks = (context: TeamContext) =>
  show(context, personOf(context.core.storage.sql, context.actor.id) ?? null);

const gate = (context: TeamContext) =>
  positionsPerson(context.core.storage.sql, {
    off: teamOn(context.core) ? null : teamOffRefusal(teamBroken(context.core)),
    actorId: context.actor.id,
  });

/** Saves the choices, first first: the goal alone, or each skating position at its place. */
function save(context: TeamContext, person: string, order: Position[]) {
  const sql = context.core.storage.sql;
  savePositions(
    sql,
    person,
    order[0] === "G"
      ? { kind: "goalie" }
      : {
          kind: "skater",
          ...Object.fromEntries(
            SKATER_POSITIONS.map((position) => [
              position,
              order.includes(position) ? order.indexOf(position) + 1 : null,
            ]),
          ),
        },
    "self",
    context.actor.id,
  );
}

/** `<slot>:ranks-pick`: one choice changed; the others close up behind it. */
export function pickRank(context: TeamContext) {
  const { core, i } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () =>
    changeRank(context),
  );
}

function changeRank(context: TeamContext) {
  const person = gate(context);
  const at = Number(subjectOf(context)) - 1;
  const value = context.i.data?.values?.[0] as Position | "none" | undefined;
  if (!(at >= 0 && at < WORDS.length) || !value) return show(context, person);
  const kept = choices(context, person).filter(
    (position) => position !== "G" && position !== value,
  );
  const order =
    value === "G"
      ? (["G"] as Position[])
      : value === "none"
        ? choices(context, person).filter((_, n) => n !== at)
        : kept.toSpliced(at, 0, value).slice(0, WORDS.length);
  // Goalie keeps the skating ranks; leaving the goal brings them back behind the new first choice.
  if (value !== "G" && choices(context, person)[0] === "G")
    order.splice(
      0,
      order.length,
      value as Position,
      ...context.core.storage.sql
        .exec<{ position: Position }>(
          "SELECT position FROM position_ranks WHERE person_id = ? AND rank IS NOT NULL AND position <> ? ORDER BY rank",
          person,
          value,
        )
        .toArray()
        .map((one) => one.position),
    );
  try {
    save(context, person, order);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return privateReply(error.message, [positionsRow()]);
  }
  // With nothing chosen above it, a choice closes up: name the list it landed in.
  return show(
    context,
    person,
    value !== "none"
      ? `${WORDS[order.indexOf(value)]} choice: ${POSITION_NAMES[value].toLowerCase()}`
      : // The next one moves up into the place.
        `${WORDS[at]} choice: ${order[at] ? POSITION_NAMES[order[at]].toLowerCase() : "none"}`,
  );
}

/** `ranks-goalie`, from a message sent before: saved at once; the skating ranking is kept. */
export function ranksGoalie(context: TeamContext) {
  const person = gate(context);
  save(context, person, ["G"]);
  return show(context, person, "Positions saved");
}

/** `ranks-submit`: the form an older message opened. */
export function ranksSubmit(context: TeamContext) {
  const { core, i, actor } = context;
  const ranking: Record<string, string | null> = {};
  for (const p of SKATER_POSITIONS) {
    const picked = modalValue(i, p)?.values?.[0] ?? null;
    ranking[p] = picked === "no" ? null : picked;
  }
  const person = gate(context);
  try {
    savePositions(
      core.storage.sql,
      person,
      { kind: "skater", ...ranking },
      "self",
      actor.id,
    );
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return privateReply(error.message, [positionsRow()]);
  }
  return show(context, person, "Positions saved");
}

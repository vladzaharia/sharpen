import { DUTY_NAMES } from "../copy";
import { escapeMarkdown } from "../discord-layout";
import { EMOJI_MEANING, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { Answerer } from "./availability";
import { cantDoIt, DUTIES, type Duty, gameDuties, setDuty } from "./duties";
import type { WhosIn } from "./whos-in";

type Sql = Pick<SqlStorage, "exec">;

export const DUTY_CHANGED = "Duty changed";

/** A duty's word, with its emoji beside it once the emoji is in the meaning table. */
const dutyWord = (duty: Duty) => {
  const key = `duty_${duty}`;
  return key in EMOJI_MEANING
    ? `${textEmoji(key as Parameters<typeof textEmoji>[0])} ${DUTY_NAMES[duty]}`
    : DUTY_NAMES[duty];
};

/** The card's duty line, "Pucks Kim · Water Bo", in the fixed duty order; null while nobody holds one. */
export function dutyLine(who: WhosIn): string | null {
  return who.duties.length
    ? who.duties
        .map((h) => `${dutyWord(h.duty as Duty)} ${escapeMarkdown(h.name)}`)
        .join(" · ")
    : null;
}

/** The version of a duty's row; 0 while it has none. */
export const dutyVersion = (sql: Sql, gameId: string, duty: string): number =>
  sql
    .exec<{ version: number }>(
      "SELECT version FROM game_duties WHERE game_id = ? AND duty = ?",
      gameId,
      duty,
    )
    .toArray()[0]?.version ?? 0;

/** Gives the duty to the player a Captain or Alternate picked, or leaves it open; the value is `<personId or open>.<version shown>`, refused when the duty changed since. */
export function applyDutyPick(
  sql: Sql,
  who: Pick<Answerer, "personId" | "rank">,
  gameId: string,
  duty: Duty,
  value: string,
  now: number,
) {
  const at = value.lastIndexOf(".");
  const picked = value.slice(0, at);
  if (at < 0 || dutyVersion(sql, gameId, duty) !== Number(value.slice(at + 1)))
    throw new InputError(DUTY_CHANGED);
  setDuty(sql, who, gameId, duty, picked === "open" ? null : picked, now);
}

/** The holder gives a duty up, unless it was handed on or changed since they were shown it; the version rides in the id after the duty. */
export function passDuty(
  sql: Sql,
  gameId: string,
  personId: string,
  arg: string,
  now: number,
) {
  const [duty = "", version = ""] = arg.split(".");
  if (!(DUTIES as readonly string[]).includes(duty))
    throw new InputError(DUTY_CHANGED);
  const held = gameDuties(sql, gameId).find((row) => row.duty === duty);
  if (!held || held.personId !== personId)
    throw new InputError("That duty is not yours");
  if (dutyVersion(sql, gameId, duty) !== Number(version))
    throw new InputError(DUTY_CHANGED);
  cantDoIt(sql, personId, gameId, duty as Duty, now);
}

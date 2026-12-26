/** The lines as every ticket says them, the week's and the night's. */
import type { Core } from "../../core/module";
import { type Fact, name } from "../../discord/parts";
import { lineEmoji } from "../../emojis";
import { nameOf } from "../../people/facts";
import { slotKind, slotLine, slotOrder } from "../lineup-slots";
import { readRoster } from "../roster";

/** A published lineup, one fact a line, then the defense and who is in goal. Whoever has since dropped is left out. */
export function lineupFacts(
  core: Core,
  gameId: string,
  goalie?: string,
): Fact[] | undefined {
  const roster = readRoster(core.storage.sql, gameId);
  if (roster?.state !== "published") return;
  const out = new Set(
    core.storage.sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ? AND status = 'out'",
        gameId,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const slots = (roster.publishedSlots ?? [])
    .filter(({ personId }) => !out.has(personId))
    .sort((a, b) => slotOrder(a.slot, b.slot));
  const names = (ids: string[]) =>
    ids.map((id) => name(nameOf(core.storage.sql, id))).join(", ");
  const on = (kind: string, line?: number) =>
    slots
      .filter(
        ({ slot }) =>
          slotKind(slot) === kind && (!line || slotLine(slot) === line),
      )
      .map(({ personId }) => personId);
  const goal = goalie ? [goalie] : on("goal");
  return [
    ...new Set(
      slots.flatMap(({ slot }) =>
        slotKind(slot) === "line" ? [slotLine(slot)] : [],
      ),
    ),
  ]
    .map((n): Fact => [lineEmoji(n), `Line ${n}`, names(on("line", n))])
    .concat(
      on("pair").length ? [["pos_d", "Defense", names(on("pair"))]] : [],
      goal.length ? [["goalie_start", "Goalie", names(goal)]] : [],
    );
}

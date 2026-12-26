import type { Interaction } from "../protocol";

/**
 * What a button of an old message does today. No custom id changes its meaning and none is dropped: whoever retires
 * one adds a line here, with the control that replaces it. `test/old-ids.test.ts` presses every id there ever was.
 *
 *   [/^tm:me:games:(\d+)$/, "tm:v:-:games:$1"],
 */
export const OLD_IDS: readonly (readonly [old: RegExp, today: string])[] = [
  // The team panel: a player's games are on Next.
  [/^tm:me:[^:]+:team(?::\d+)?$/, "tm:me:-:next"],
  // Skater and goalie ranks are one page.
  [/^tm:(me:[^:]+|dm:\d+:[^:]+):ranks-(?:skater|goalie)$/, "tm:$1:ranks"],
  // Announcements & events: a Captain writes, changes and takes down on "What is up"; other games are on Calendar.
  [
    /^(tm:game:[^:]+):announce(?:-(?:edit|remove|delete|post|save))?:.*$/,
    "$1:words",
  ],
  [/^tm:game:[^:]+:(?:other-games|pick-game):.*$/, "tm:me:-:calendar"],
];

export const todaysId = (id: string, table = OLD_IDS) => {
  const line = table.find(([old]) => old.test(id));
  return line ? id.replace(line[0], line[1]) : id;
};

/** A press or a submitted form with today's id in place of an old one, before anything reads where it belongs. */
export function todaysInteraction(i: Interaction, table = OLD_IDS) {
  if ((i.type === 3 || i.type === 5) && i.data?.custom_id)
    i.data.custom_id = todaysId(i.data.custom_id, table);
  return i;
}

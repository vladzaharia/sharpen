/**
 * What a button of an old message does today. No custom id changes its meaning and none is dropped: whoever retires
 * one adds a line here, with the control that replaces it. `test/old-ids.test.ts` presses every id there ever was.
 *
 *   [/^tm:me:games:(\d+)$/, "tm:v:-:games:$1"],
 */
export const OLD_IDS: readonly (readonly [old: RegExp, today: string])[] = [];

export const todaysId = (id: string, table = OLD_IDS) => {
  const line = table.find(([old]) => old.test(id));
  return line ? id.replace(line[0], line[1]) : id;
};

/** Shared wording for the web client and the Discord messages. */

/** The one unit for blade work. Ring life is counted in cycles elsewhere. */
export const PASSES = "passes";
export const PASSES_PER_BLADE = "Passes per blade";
export const HOLLOW_CHANGE_PASSES = 10;

/** The hollow-change rule, as a label, a badge and a sentence. */
export const HOLLOW_CHANGE_RULE = `Hollow change · ${HOLLOW_CHANGE_PASSES} ${PASSES} per blade`;
export const HOLLOW_CHANGE_BADGE = `${HOLLOW_CHANGE_PASSES} ${PASSES}`;
export const HOLLOW_CHANGE_ORDER = "May take longer. Sharpened last.";
export const HOLLOW_CHANGE_NEEDS = `Hollow change needs ${HOLLOW_CHANGE_PASSES} ${PASSES} per blade.`;

export const passes = (count: number) => `${count} ${PASSES}`;
export const confirmPasses = (count: number) => `Confirm ${passes(count)}`;

/** Ring life is counted in cycles: one pass of one blade is one cycle. */
export const CYCLES = "cycles";
export const CYCLES_LEFT = "Cycles left";
export const cycles = (count: number) => `${count} ${CYCLES}`;
export const cyclesLeft = (count: number) => `${cycles(count)} left`;
export const passesPerBlade = (count: number) => `${passes(count)} per blade`;

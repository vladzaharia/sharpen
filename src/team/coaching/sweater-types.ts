/** What a player says before a scrimmage about the sweater they will wear. `color` is a code of `shirtColors`. */
export type Sweater =
  | { answer: "worn"; number: number; color: number }
  | { answer: "goal" }
  | { answer: "skip" };

/** What the ticket asks. Absent: nothing is asked and nothing is shown. */
export type SweaterAsk = {
  /** The person's own answer for this game. */
  said?: Sweater;
  /** The sweater of the first button. Absent: none is known. */
  offer?: { number: number; color: number };
  /** The team's two sweater colors, tonight's first where the game says one. */
  colors: number[];
  /** Tonight's color, where the game says one and film knows it. */
  tonight?: number;
};

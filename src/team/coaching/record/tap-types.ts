// "Is this you?": the contract between the server and the player's panel. Types alone, safe for a page to import.
//
// Read:   GET  <hone>/taps?id=<film>          -> Taps
// Action: POST <hone>/taps?id=<film>  TapPress -> Taps, as it stands after it
// Both answer "not found" to whoever may not ask: somebody who is no player in this film, a goalie, somebody left out
// or forgotten, a film that was withdrawn. Times are film seconds.

/** Me, or Not me. */
export type TapAnswer = "me" | "not";

/** One shift of the film, whose it is not known. */
export type TapShift = {
  /** Names the shift in a press. Opaque. */
  shift: string;
  /** Its place among the player's shifts in this film, counted with it: "Shift 5 of 6". */
  number: number;
  of: number;
  /** Where the shift begins and ends. */
  from: number;
  to: number;
};

export type TapQuestion = TapShift & {
  /** The six seconds that are played (less where the shift is shorter). */
  clip: { from: number; to: number };
  /** Whom the ring follows during `clip`: a path of the record, as the page's own minutes have them. */
  path: number;
  /** Confirmed teammates surely on the ice during `clip`, by name, as this player is told them. */
  with: string[];
};

export type TapAnswered = TapShift & {
  answer: TapAnswer;
  /** The `clip` of its question, so that a take back names the moment that was seen. */
  clip: TapQuestion["clip"];
};

export type Taps = {
  /** "Question 1 of 3": `answered.length + 1` of `questions`. */
  questions: number;
  /** Still open, the one that settles most first. Skip goes to the next and sends nothing. Empty: nothing left to check. */
  ask: TapQuestion[];
  /** The player's own answers, in film order. Each can be taken back. One that may be about several shifts is here once. */
  answered: TapAnswered[];
  /**
   * The starts of the shifts that are the player's own now, in film order: those the shifts resource marks `mine` (its
   * `on`, in seconds here). Its ids are counted anew after an answer, so go by these.
   */
  mine: number[];
};

/** `answer: null` takes the answer back. Pressing the same again changes nothing. */
export type TapPress = { shift: string; answer: TapAnswer | null };

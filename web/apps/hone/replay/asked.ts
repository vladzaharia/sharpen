import { type RefObject, useRef, useState } from "react";
import type { AnswerSide } from "./answer-paint";
import { answerWords } from "./answer-words";
import type { Desk } from "./use-desk";

/** What the reader said to the open question, and which side of the answer
 * stands. The page needs it too: its paint and its row follow the side. */
export type Asked = {
  /** Empty for an answer nobody had to choose. */
  said?: string;
  say(said: string): void;
  side: AnswerSide;
  turn(side: AnswerSide): void;
  /** The drawn play, while it has the play button. */
  play: RefObject<{ toggle(): void } | null>;
  drawing: boolean;
  setDrawing(playing: boolean): void;
};

export function useAsked(desk: Desk): Asked {
  const { moment } = desk;
  const id = moment?.id;
  const play = useRef<{ toggle(): void }>(null);
  const [drawing, setDrawing] = useState(false);
  // Back from a drill, the answer is still open, and so is what to do.
  const fresh = () =>
    id !== undefined && desk.bookmark?.read === id
      ? { id, said: "", side: "do" as const }
      : { id };
  const [state, set] = useState<{
    id?: string;
    said?: string;
    side?: AnswerSide;
  }>(fresh);
  if (state.id !== id) set(fresh());
  const { said, side } = state.id === id ? state : { said: undefined };
  return {
    said,
    // Without its film an answer opens on what to do.
    say: (said) => set({ id, said, side: desk.trouble && "do" }),
    // Nothing is drawn for what was done right.
    side:
      side === "do" && moment && answerWords(moment, moment.goalie).play
        ? side
        : "film",
    turn: (side) => {
      if (said !== undefined) set((now) => ({ ...now, side }));
    },
    play,
    drawing,
    setDrawing,
  };
}

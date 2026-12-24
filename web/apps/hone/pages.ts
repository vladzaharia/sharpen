import { createContext, useContext } from "react";
import type { AwayReturn } from "./away";
import type { ScrimmageReturn, Visit } from "./data";
import type { PracticeView } from "./practice";
import type { ReviewVisit } from "./review/model";

export type Inner = {
  practice?: PracticeView;
  away?: AwayReturn["view"];
  review?: ReviewVisit;
  scrimmage?: ScrimmageReturn;
};
export type Move = "push" | "replace" | "tab";
export type Nested = {
  /** Asks before another page is opened. `session` also asks for one of
   * practice itself, which a draft of the plan survives and a timer does not. */
  protectPlan: (
    confirm: () => Promise<boolean>,
    session?: boolean,
  ) => () => void;
  current?: Inner;
  previous?: Inner;
  /** Whether the step back is to the overview. */
  fromHome: boolean;
  open: (target: Visit, inner: Inner, from: Inner, move?: Move) => void;
};
export const HonePages = createContext<Nested | undefined>(undefined);
export const useHonePages = () => useContext(HonePages);

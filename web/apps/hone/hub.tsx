import type { LearningJump } from "../../../src/team/coaching/learning-types";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import type { HubData, Screen, Visit } from "./data";
import { Overview } from "./hub/overview";
import { Basic } from "./hub-basic";
import type { Origin } from "./return";
import type { FilmExample } from "./review/model";

export type HomeProps = {
  data: HubData;
  staff: boolean;
  go: (page: Screen, detail?: string, player?: string) => void;
  examples: (example: FilmExample) => void;
  jump?: (jump: LearningJump, study?: string) => void;
  visit?: (target: Visit) => void;
  send: (
    change: PracticeChange,
    id?: string,
    says?: {
      wait?: boolean;
      when?: (practice: HubData["practice"]) => boolean;
    },
  ) => Promise<boolean>;
  busy: boolean;
  origin?: Origin;
  /** The team's own color. */
  color?: string;
};

export function Hub(props: HomeProps) {
  const plus = !!props.data.plus && !!props.data.hone;
  return plus ? <Overview {...props} /> : <Basic {...props} />;
}

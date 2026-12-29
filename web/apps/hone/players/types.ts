import type { HubData, Visit } from "../data";
import type { Origin } from "../return";
import type { ReviewProps } from "../review/model";

export type PlayersProps = {
  data: HubData;
  staff: boolean;
  /** The player and the date of the address. */
  visit: Visit;
  busy: boolean;
  offline: boolean;
  color?: string;
  logo?: string | null;
  origin?: Origin;
  clip: ReviewProps["clip"];
  write: NonNullable<ReviewProps["tell"]>;
  /** Another side or date of this page: the way back stays where it was. */
  change: (visit: Visit) => void;
  go: (visit: Visit) => void;
  onBack: () => void;
};

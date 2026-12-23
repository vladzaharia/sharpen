import type { ReactNode } from "react";
import type { RinkGuideId } from "../../src/core/rink-guides";
import type { Tonight } from "./all";
import type { GuideGame } from "./guide";

/** What the row of a rink says: "Sat 8:15 PM" over "Game". */
export type RowFact = { text: string; what: string; own?: boolean };

/** What an app knows about the person who reads the guides. */
export type Reader = {
  next?: Tonight;
  facts: Partial<Record<RinkGuideId, RowFact>>;
  /** Still reading what is on. A row says nothing until then. */
  reading: boolean;
  /** Where they play, soonest first. */
  first: RinkGuideId[];
  /** Their next game at a rink, on the ice that was asked for. */
  gameAt(id: RinkGuideId, sheet?: number): GuideGame | undefined;
  /** What they have at a rink and what is on there, over its services. */
  own(id: RinkGuideId): ReactNode;
};

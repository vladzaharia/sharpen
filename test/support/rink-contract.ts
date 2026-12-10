import type { Pack } from "../../src/stick-puck/types";

export type Fixture = {
  /** A system no registered pack uses yet: a pack of fixture rinks that use it, in place of Seattle. */
  pack?: Pack;
  body: () => string;
  /** Payloads the system could change into, each of which must be refused. */
  reshaped: Record<string, () => string>;
  /** The same sample with every session starting at 02:30 on 2027-03-14, a time that does not exist in the pack's zone. */
  gap: () => string;
  /** Page `n` of `of` pages as the system sends it, the sample's sessions spread across the pages. Required when the adapter pages. */
  page?: (n: number, of: number) => string;
};

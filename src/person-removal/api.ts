/** What the operator's page and `/api/platform/servers/<id>/remove-person` say to each other. */
import type { FoundPerson } from "../team/coaching/leave-out";
import type { Look } from "./look";
import type { Kind } from "./places";
import type { Text } from "./proof";

/** `?find=<word>` */
export type Found = { csrf: string; people: FoundPerson[] };
/** `?person=<id>`. A refusal is the sentence that stands where the press would be. */
export type Looked = { csrf: string; person: Look; refusal: string | null };
export type Removal = {
  id: string;
  /** Empty in every answer: the page keeps the name it has, the server never stores it. */
  name: string;
  records: number;
  /** What the last search still found, and of which kinds. */
  left: number;
  kinds: Kind[];
  step: "asks" | "pools" | "directory" | "record" | "proof" | "done";
};
/** `?removal=<id>` */
export type Removing = { csrf: string; removal: Removal };
/** The body of the POST. A changed number answers 409 with the code `stale`. */
export type Remove = {
  personId: string;
  name: string;
  counts: Look["counts"];
  league: boolean;
  film: boolean;
};
/** The answer to the POST: what others wrote with the name in it comes this once. */
export type Removed = { removal: Removal; texts: Text[] };

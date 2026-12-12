import type { Revision } from "../books/types";
import data from "../books/usah/2025-29-r2.json" with { type: "json" };
import { seedRevision } from "./revision";
import type { SeedSet } from "./types";

const previousId = "usah:2025-29";
export const USAH_2025_29: SeedSet = {
  id: `${previousId}:reference-3`,
  previousIds: [previousId, `${previousId}:reference-2`],
  authority: "usah",
  provider: null,
  leagueRef: null,
  title: "USA Hockey rules",
  revisionLabel: "2025-29",
  ...seedRevision(data as unknown as Revision, "usah"),
  values: [],
};

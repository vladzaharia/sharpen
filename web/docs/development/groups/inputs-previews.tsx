import type { Previews } from "../catalog";
import RosterEntry from "../examples/RosterEntry";
import SubOffer from "../examples/SubOffer";
import type { examples } from "./inputs";

export const previews = {
  "SubOffer.tsx": SubOffer,
  "RosterEntry.tsx": RosterEntry,
} satisfies Previews<typeof examples>;

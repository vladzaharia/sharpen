import type { Previews } from "../catalog";
import FindSubs from "../examples/FindSubs";
import IceTime from "../examples/IceTime";
import InviteSettings from "../examples/InviteSettings";
import ModuleAccess from "../examples/ModuleAccess";
import RosterEntry from "../examples/RosterEntry";
import SubOffer from "../examples/SubOffer";
import SubRequests from "../examples/SubRequests";
import type { examples } from "./inputs";

export const previews = {
  "SubOffer.tsx": SubOffer,
  "RosterEntry.tsx": RosterEntry,
  "ModuleAccess.tsx": ModuleAccess,
  "IceTime.tsx": IceTime,
  "InviteSettings.tsx": InviteSettings,
  "FindSubs.tsx": FindSubs,
  "SubRequests.tsx": SubRequests,
} satisfies Previews<typeof examples>;

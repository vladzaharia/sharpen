import type { Previews } from "../catalog";
import FindSubs from "../examples/FindSubs";
import GameFilters from "../examples/GameFilters";
import IceTime from "../examples/IceTime";
import InviteSettings from "../examples/InviteSettings";
import JerseyNumber from "../examples/JerseyNumber";
import ModuleAccess from "../examples/ModuleAccess";
import RosterEntry from "../examples/RosterEntry";
import SubOffer from "../examples/SubOffer";
import type { examples } from "./inputs";

export const previews = {
  "SubOffer.tsx": SubOffer,
  "RosterEntry.tsx": RosterEntry,
  "ModuleAccess.tsx": ModuleAccess,
  "IceTime.tsx": IceTime,
  "InviteSettings.tsx": InviteSettings,
  "FindSubs.tsx": FindSubs,
  "GameFilters.tsx": GameFilters,
  "JerseyNumber.tsx": JerseyNumber,
} satisfies Previews<typeof examples>;

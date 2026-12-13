import type { Previews } from "../catalog";
import BenchMention from "../examples/BenchMention";
import CaptainList from "../examples/CaptainList";
import ClubTree from "../examples/ClubTree";
import DrillTags from "../examples/DrillTags";
import InviteGroup from "../examples/InviteGroup";
import PlayerTransfer from "../examples/PlayerTransfer";
import RinkPath from "../examples/RinkPath";
import type { examples } from "./selection";

export const previews = {
  "CaptainList.tsx": CaptainList,
  "InviteGroup.tsx": InviteGroup,
  "DrillTags.tsx": DrillTags,
  "PlayerTransfer.tsx": PlayerTransfer,
  "RinkPath.tsx": RinkPath,
  "ClubTree.tsx": ClubTree,
  "BenchMention.tsx": BenchMention,
} satisfies Previews<typeof examples>;

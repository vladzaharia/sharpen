import type { EquipmentPool } from "./equipment";
import type { RinkFeed } from "./stick-puck/feed";
import type { LeagueFeed } from "./team/league/feed";
import type { Workshop } from "./workshop";

export type Env = Omit<
  Cloudflare.Env,
  | "WORKSHOPS"
  | "REVIEW_WORKSHOPS"
  | "EQUIPMENT_POOLS"
  | "LEAGUE_FEEDS"
  | "RINK_FEEDS"
> & {
  WORKSHOPS: DurableObjectNamespace<Workshop>;
  REVIEW_WORKSHOPS: DurableObjectNamespace<Workshop>;
  EQUIPMENT_POOLS: DurableObjectNamespace<EquipmentPool>;
  LEAGUE_FEEDS: DurableObjectNamespace<LeagueFeed>;
  RINK_FEEDS: DurableObjectNamespace<RinkFeed>;
};

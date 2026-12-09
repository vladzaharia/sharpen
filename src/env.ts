import type { EquipmentPool } from "./equipment";
import type { LeagueFeed } from "./team/league/feed";
import type { Workshop } from "./workshop";

export type Env = Omit<
  Cloudflare.Env,
  "WORKSHOPS" | "EQUIPMENT_POOLS" | "LEAGUE_FEEDS"
> & {
  WORKSHOPS: DurableObjectNamespace<Workshop>;
  EQUIPMENT_POOLS: DurableObjectNamespace<EquipmentPool>;
  LEAGUE_FEEDS: DurableObjectNamespace<LeagueFeed>;
};

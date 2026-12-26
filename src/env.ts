import type { AskLedger } from "./ask-ledger";
import type { EquipmentPool } from "./equipment";
import type { RinkFeed } from "./stick-puck/feed";
import type { HoneCoordinator } from "./team/coaching/coordinator";
import type { HoneRunner } from "./team/coaching/runner";
import type { LeagueFeed } from "./team/league/feed";
import type { Workshop } from "./workshop";

export type Env = Omit<
  Cloudflare.Env,
  | "HONE_COORDINATOR"
  | "HONE_RUNNERS"
  | "WORKSHOPS"
  | "REVIEW_WORKSHOPS"
  | "EQUIPMENT_POOLS"
  | "LEAGUE_FEEDS"
  | "RINK_FEEDS"
  | "ASK_LEDGERS"
> & {
  HONE_COORDINATOR: DurableObjectNamespace<HoneCoordinator>;
  HONE_RUNNERS: DurableObjectNamespace<HoneRunner>;
  WORKSHOPS: DurableObjectNamespace<Workshop>;
  REVIEW_WORKSHOPS: DurableObjectNamespace<Workshop>;
  EQUIPMENT_POOLS: DurableObjectNamespace<EquipmentPool>;
  LEAGUE_FEEDS: DurableObjectNamespace<LeagueFeed>;
  RINK_FEEDS: DurableObjectNamespace<RinkFeed>;
  ASK_LEDGERS: DurableObjectNamespace<AskLedger>;
};

import type { AskLedger } from "./ask-ledger";
import type { EquipmentPool } from "./equipment";
import type { RinkFeed } from "./stick-puck/feed";
import type { HoneCoordinator } from "./team/coaching/coordinator";
import type { FilmStore } from "./team/coaching/film-store";
import type { LearningStore } from "./team/coaching/places/machine";
import type { RatingStore } from "./team/coaching/ratings-send";
import type { HoneRunner } from "./team/coaching/runner";
import type { SheetStore } from "./team/coaching/saved-sheets";
import type { HoneSaver } from "./team/coaching/saver";
import type { LeagueFeed } from "./team/league/feed";
import type { Workshop } from "./workshop";

export type Env = Omit<
  Cloudflare.Env,
  | "HONE_COORDINATOR"
  | "HONE_RUNNERS"
  | "HONE_SAVER"
  | "HONE_STORE"
  | "HONE_RATINGS"
  | "HONE_SHEETS"
  | "HONE_LEARNING"
  | "WORKSHOPS"
  | "REVIEW_WORKSHOPS"
  | "EQUIPMENT_POOLS"
  | "LEAGUE_FEEDS"
  | "RINK_FEEDS"
  | "ASK_LEDGERS"
> & {
  HONE_COORDINATOR: DurableObjectNamespace<HoneCoordinator>;
  HONE_RUNNERS: DurableObjectNamespace<HoneRunner>;
  HONE_SAVER: DurableObjectNamespace<HoneSaver>;
  /** The private store of the saved film. */
  HONE_STORE: Fetcher & FilmStore;
  /** Bound only in a deploy: tests and previews send nothing. */
  HONE_RATINGS?: Fetcher & RatingStore;
  HONE_SHEETS?: Fetcher & SheetStore;
  HONE_LEARNING?: Fetcher & LearningStore;
  WORKSHOPS: DurableObjectNamespace<Workshop>;
  REVIEW_WORKSHOPS: DurableObjectNamespace<Workshop>;
  EQUIPMENT_POOLS: DurableObjectNamespace<EquipmentPool>;
  LEAGUE_FEEDS: DurableObjectNamespace<LeagueFeed>;
  RINK_FEEDS: DurableObjectNamespace<RinkFeed>;
  ASK_LEDGERS: DurableObjectNamespace<AskLedger>;
};

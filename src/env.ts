import type { EquipmentPool } from "./equipment";
import type { Workshop } from "./workshop";

export type Env = Omit<Cloudflare.Env, "WORKSHOPS" | "EQUIPMENT_POOLS"> & {
  WORKSHOPS: DurableObjectNamespace<Workshop>;
  EQUIPMENT_POOLS: DurableObjectNamespace<EquipmentPool>;
};

import type { Workshop } from "./workshop";

export type Env = Omit<Cloudflare.Env, "WORKSHOPS"> & {
  WORKSHOPS: DurableObjectNamespace<Workshop>;
};

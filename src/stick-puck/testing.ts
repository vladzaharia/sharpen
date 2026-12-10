// Imported only from test/: scripts/check-rink-sources.mjs fails any import from src/.
import { ADAPTERS, type AnyAdapter, extraAdapters } from "./adapters/index";
import { extraPacks, PACKS } from "./packs/index";
import type { Pack } from "./types";

/** Registers packs and adapters for the running test file and returns the call that removes them. An id a production registry has is refused. */
export function registerForTests(input: {
  packs: Pack[];
  adapters: AnyAdapter[];
}): () => void {
  for (const pack of input.packs)
    if (Object.hasOwn(PACKS, pack.id))
      throw new Error(`pack ${pack.id} is registered`);
  for (const adapter of input.adapters)
    if (Object.hasOwn(ADAPTERS, adapter.id))
      throw new Error(`adapter ${adapter.id} is registered`);
  for (const pack of input.packs) extraPacks.set(pack.id, pack);
  for (const adapter of input.adapters) extraAdapters.set(adapter.id, adapter);
  return () => {
    for (const pack of input.packs) extraPacks.delete(pack.id);
    for (const adapter of input.adapters) extraAdapters.delete(adapter.id);
  };
}

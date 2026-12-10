import type { SectionStore } from "../core/sections";
import { syncArenaPosts } from "./posts";
import { type SpSettings, saveSpSettings, spSettings } from "./settings";

/**
 * The Ice times section's store: its field ids are the stored settings' keys. A save posts what it
 * now allows at once (and re-arms a post that gave up), as the Discord form did; a cleared
 * channel is retired and a changed group edited by the next pass.
 */
export const iceStore: SectionStore = {
  read: (core) => ({ ...spSettings(core.storage.sql) }),
  save(core, values, by) {
    const now = Date.now();
    saveSpSettings(core.storage.sql, values as Partial<SpSettings>, by, now);
    syncArenaPosts(core, now, true);
  },
};

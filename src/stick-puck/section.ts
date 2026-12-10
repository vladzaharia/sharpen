import { postTimeLabel, STICK_PUCK_UNAVAILABLE } from "../copy";
import type { SectionStore } from "../core/sections";
import { InputError } from "../errors";
import { zoneName } from "../zones";
import { syncArenaPosts } from "./posts";
import {
  iceReceivesLines,
  type SpSettings,
  saveSpSettings,
  serverZone,
  spSettings,
} from "./settings";

/**
 * The Ice times section's store: its field ids are the stored settings' keys. A save posts what it
 * now allows at once (and re-arms a post that gave up), as the Discord form did; a cleared
 * channel is retired and a changed group edited by the next pass.
 */
export const iceStore: SectionStore = {
  read(core) {
    try {
      return { ...spSettings(core.storage.sql) };
    } catch {
      // The module's tables are missing while it has failed to start.
      throw new InputError(STICK_PUCK_UNAVAILABLE);
    }
  },
  describe: (core, now) => ({
    receives: iceReceivesLines(core, now),
    postTimeLabel: postTimeLabel(zoneName(serverZone(core), now)),
  }),
  save(core, values, by) {
    const now = Date.now();
    saveSpSettings(core.storage.sql, values as Partial<SpSettings>, by, now);
    syncArenaPosts(core, now, true);
  },
};

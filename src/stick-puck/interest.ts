import { activeBackoff, runModuleStep } from "../core/delivery";
import type { Core } from "../core/module";
import { packOf } from "./packs/index";
import { localDate, mondayOf } from "./time";
import type { PackId } from "./types";

const LEGACY = "sp-interest-pack";
const PREFIX = "sp-interest-area:";
const SEQUENCE = "sp-interest-sequence";

type Registration = { revision: number; rinks: string[] | null };

function registrations(core: Core): PackId[] {
  const kv = core.storage.kv;
  const packs = [...kv.list({ prefix: PREFIX })].map(
    ([key]) => key.slice(PREFIX.length) as PackId,
  );
  const legacy = kv.get<PackId>(LEGACY);
  if (legacy && !packs.includes(legacy)) packs.push(legacy);
  return packs;
}

/** Record intent before sending it. A failed reply can mean the other side already applied it. */
export function registerInterest(
  core: Core,
  pack: PackId,
  rinks: string[] | null,
): number {
  const kv = core.storage.kv;
  const key = PREFIX + pack;
  const prior = kv.get<Registration>(key);
  if (prior && JSON.stringify(prior.rinks) === JSON.stringify(rinks))
    return prior.revision;
  const revision = (kv.get<number>(SEQUENCE) ?? 0) + 1;
  core.storage.transactionSync(() => {
    kv.put(SEQUENCE, revision);
    kv.put(key, { revision, rinks });
    // A new rink in a followed area or region widens an existing registration
    // without a settings save. Give it the usual first-fetch grace period.
    // A pending save already has its own deadline.
    const previous = prior?.rinks;
    if (previous && rinks?.some((id) => !previous.includes(id)))
      core.storage.sql.exec(
        "UPDATE sp_settings SET follow_changed_at = ? WHERE id = 1 AND area = ? AND (follow_changed_at IS NULL OR follow_changed_at <= follow_synced_at)",
        Date.now(),
        pack,
      );
    if (kv.get(LEGACY) === pack) kv.delete(LEGACY);
  });
  return revision;
}

export const interestRevision = (core: Core, pack: PackId) =>
  core.storage.kv.get<Registration>(PREFIX + pack)?.revision;

const step = (pack: PackId) => `withdraw:${pack}`;

export function withdrawalWake(core: Core, keep?: PackId): number[] {
  return registrations(core)
    .filter((pack) => pack !== keep)
    .map(
      (pack) =>
        activeBackoff(core.storage, "stick-puck", step(pack))?.until ??
        Date.now(),
    );
}

/** Each old area's acknowledgement and retry are independent of the current area's reads. */
export async function withdrawInterest(
  core: Core,
  keep?: PackId,
): Promise<void> {
  await Promise.all(
    registrations(core)
      .filter((pack) => pack !== keep)
      .map((id) =>
        runModuleStep(core.storage, "stick-puck", step(id), async () => {
          const revision = registerInterest(core, id, null);
          const pack = packOf(id);
          if (pack && core.rinks?.serverId) {
            const from = mondayOf(
              localDate(Math.floor(Date.now() / 1000), pack.timeZone),
            );
            await core.rinks.feed(id).week(from, {
              serverId: core.rinks.serverId,
              rinks: [],
              revision,
            });
          }
          if (interestRevision(core, id) === revision)
            core.storage.kv.delete(PREFIX + id);
        }),
      ),
  );
}

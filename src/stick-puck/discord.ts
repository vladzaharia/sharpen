import { GOING_EXPIRED, STICK_PUCK_UNAVAILABLE } from "../copy";
import type { Access } from "../core/access";
import type { Core } from "../core/module";
import { modulesOf } from "../core/module-registry";
import { InputError } from "../errors";
import type { Interaction } from "../protocol";
import type { Actor } from "../settings";
import { sectionSelect } from "../settings-card";
import { isGoingId, refuse, routeGoing } from "./going-discord";
import { routeSettings } from "./settings-discord";

/** The ids this module answers: its posts' controls and its section of the settings card. */
export const spOwns = (i: Interaction) =>
  (i.type === 3 || i.type === 5) &&
  /^(?:sp:|sharpen:settings(?:-submit)?:stick-puck(?::|$))/.test(
    i.data?.custom_id ?? "",
  );

export const spBroken = (core: Core) =>
  core.storage.kv.get("module-broken:stick-puck") !== undefined;

export function routeStickPuck(
  core: Core,
  i: Interaction,
  actor: Actor,
  access: Access,
): object {
  // The module gate refuses these while it is off; a broken module answers its own refusal.
  if (isGoingId(i.data?.custom_id ?? "")) {
    if (spBroken(core)) return refuse(i, STICK_PUCK_UNAVAILABLE);
    return routeGoing(core, i, actor.id);
  }
  if (spBroken(core))
    throw new InputError(
      STICK_PUCK_UNAVAILABLE,
      undefined,
      STICK_PUCK_UNAVAILABLE,
    );
  if ((i.data?.custom_id ?? "").startsWith("sharpen:settings"))
    return routeSettings(
      core,
      i,
      actor,
      sectionSelect({ access, modules: modulesOf(core.storage) }),
    );
  throw new InputError(
    "This control is no longer available.",
    undefined,
    GOING_EXPIRED,
  );
}

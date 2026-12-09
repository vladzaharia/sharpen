import { STICK_PUCK_UNAVAILABLE } from "../copy";
import type { Access } from "../core/access";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import type { Interaction } from "../protocol";
import type { Actor } from "../settings";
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
  _access: Access,
): object {
  if (spBroken(core))
    throw new InputError(
      STICK_PUCK_UNAVAILABLE,
      undefined,
      STICK_PUCK_UNAVAILABLE,
    );
  if ((i.data?.custom_id ?? "").startsWith("sharpen:settings"))
    return routeSettings(core, i, actor);
  throw new InputError(
    "This control is no longer available.",
    undefined,
    "This button expired",
  );
}

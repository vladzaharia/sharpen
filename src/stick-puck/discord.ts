import { STICK_PUCK_OFF, STICK_PUCK_UNAVAILABLE } from "../copy";
import type { Access } from "../core/access";
import type { Core } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { privateReply } from "../discord-ui";
import { InputError } from "../errors";
import type { Interaction } from "../protocol";
import type { Actor } from "../settings";
import { isGoingId, profileRows, routeGoing } from "./going-discord";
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
  // The going controls answer a module that is off or broken with a private refusal of their own.
  if (isGoingId(i.data?.custom_id ?? "")) {
    if (spBroken(core))
      return privateReply(STICK_PUCK_UNAVAILABLE, profileRows());
    if (!moduleOn(modulesOf(core.storage), "stick-puck"))
      return privateReply(STICK_PUCK_OFF, profileRows());
    return routeGoing(core, i, actor.id);
  }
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

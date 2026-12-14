import { guildActor } from "./auth";
import type { Env } from "./env";
import { InputError } from "./model";
import { isSnowflake } from "./protocol";
import type { Actor } from "./settings";

export async function connectEquipment(
  actor: Actor,
  guildId: string,
  sourceGuildId: unknown,
  env: Env,
  requestId: unknown,
  confirmLeavePool?: string,
) {
  if (
    typeof requestId !== "string" ||
    (!isSnowflake(requestId) && !/^[a-f\d-]{36}$/i.test(requestId))
  )
    throw new InputError("This request is out of date.");
  if (
    !(await env.WORKSHOPS.getByName(guildId).accessTiers(actor)).administrator
  )
    throw new InputError("Only server managers can connect equipment pools.");
  let source: { id: string; guildId: string } | undefined;
  if (sourceGuildId && sourceGuildId !== "own") {
    if (!isSnowflake(sourceGuildId) || sourceGuildId === guildId)
      throw new InputError("Choose another server or own equipment.");
    const sourceActor = await guildActor(
      { id: actor.id },
      sourceGuildId,
      env,
      true,
    );
    if (
      !sourceActor ||
      !(await env.WORKSHOPS.getByName(sourceGuildId).accessTiers(sourceActor))
        .administrator
    )
      throw new InputError("You must manage both servers to share equipment.");
    const descriptor = await env.WORKSHOPS.getByName(
      sourceGuildId,
    ).equipmentDescriptor(sourceActor, sourceGuildId);
    if (descriptor.exclusive)
      throw new InputError("That server permanently uses its own equipment.");
    source = descriptor;
  }
  return env.WORKSHOPS.getByName(guildId).connectEquipment(
    actor,
    guildId,
    source,
    requestId,
    confirmLeavePool,
  );
}

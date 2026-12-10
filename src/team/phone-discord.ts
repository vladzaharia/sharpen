import { runMutation } from "../core/ledger";
import { InputError } from "../errors";
import { rankRoles } from "./card";
import type { TeamContext } from "./discord";
import { phoneClearedMessage } from "./dm-messages";
import { setPhone } from "./phone";
import { personOf } from "./positions";

/**
 * `tm:dm:<guildId>:-:phone-clear` in the DM that says a number was saved. It acts only for the person who presses:
 * the person is the presser's own, never read from the id. The DM becomes the confirmation, with no control left.
 */
export function dmPhoneClear(context: TeamContext) {
  const { core, i, actor } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const sql = core.storage.sql;
    const personId = personOf(sql, actor.id);
    if (!personId) throw new InputError("Profile not found.");
    setPhone(sql, personId, personId, "", Math.floor(Date.now() / 1000), {
      roles: rankRoles(core),
    });
    return { type: 7, data: phoneClearedMessage() };
  });
}

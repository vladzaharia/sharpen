import { PHONE_RETRY } from "../copy";
import { runMutation } from "../core/ledger";
import { refused } from "../discord/refusals";
import { modalValue, privateMessage } from "../discord-ui";
import { InputError } from "../errors";
import { cleanServerName } from "../server-name";
import { rankRoles } from "./card";
import type { TeamContext } from "./discord";
import { phoneClearedMessage, phoneSavedMessage } from "./dm-messages";
import { setPhone } from "./phone";
import { phoneChangeRow, phoneModal } from "./phone-controls";
import { personOf } from "./positions";

const guildOf = (context: TeamContext) =>
  context.i.data?.custom_id?.split(":")[2] ?? "";

/** Saves or clears the number of the person who pressed: the person is the presser's own, never read from the id. */
function writeOwn(context: TeamContext, phone: string) {
  const { core, actor } = context;
  const sql = core.storage.sql;
  const personId = personOf(sql, actor.id);
  if (!personId) throw new InputError("Profile not found.");
  setPhone(sql, personId, personId, phone, Math.floor(Date.now() / 1000), {
    roles: rankRoles(core),
  });
}

/** `tm:dm:<guildId>:-:phone-clear`: the DM becomes the confirmation, with a way to add a number again. */
export function dmPhoneClear(context: TeamContext) {
  const { core, i } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    writeOwn(context, "");
    const server = core.storage.kv.get<{ name: string }>("server-brand");
    const name = cleanServerName(server?.name);
    return { type: 7, data: phoneClearedMessage(guildOf(context), name) };
  });
}

/** `tm:dm:<guildId>:-:phone-change` opens the phone modal. */
export function dmPhoneChange(context: TeamContext) {
  if (!personOf(context.core.storage.sql, context.actor.id))
    throw new InputError("Profile not found.");
  return phoneModal(guildOf(context));
}

/** `tm:dm:<guildId>:-:phone-submit` saves the number as the person; a number that does not pass comes back with a way to retry. */
export function dmPhoneSubmit(context: TeamContext) {
  const { core, i } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    try {
      writeOwn(context, modalValue(i, "phone")?.value ?? "");
    } catch (error) {
      if (
        !(error instanceof InputError) ||
        error.message === "Profile not found."
      )
        throw error;
      const unread = error.message === "Enter a valid phone number.";
      return privateMessage(
        refused(
          unread
            ? "That number wasn't saved"
            : error.message.replace(/\.$/, ""),
          [phoneChangeRow(guildOf(context), PHONE_RETRY)],
          unread ? "Write it like 206 555 0123" : undefined,
        ),
      );
    }
    return { type: 7, data: phoneSavedMessage(guildOf(context)) };
  });
}

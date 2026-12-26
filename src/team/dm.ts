import { webUrl } from "../discord-layout";
import type { Interaction, MessageRows } from "../protocol";

/** `tm:dm:<guildId>:<subject>:<action>` (design 8.9); the only interaction accepted outside a server. */
export const DM_ID =
  /^(?:tm|sharpen|sp):dm:(\d{17,20}):([0-9a-f-]{36}(?:\.[0-9a-f]{8}){0,4}|[a-z0-9:-]{1,40}|-):([a-z-]{1,20})(?::(\d{1,2}(?:-\d{1,2}){3}|\d{1,10}|[0-9a-f]{8}))?$/;

/** The server a direct-message component belongs to, or undefined for every other interaction. */
export function dmGuild(i: Interaction): string | undefined {
  if (i.guild_id || !i.user || (i.type !== 3 && i.type !== 5)) return;
  return DM_ID.exec(i.data?.custom_id ?? "")?.[1];
}

/** A direct message cannot open the Activity, so its control is the web app. */
export const dmRows = (): MessageRows => [
  {
    type: 1,
    components: [
      { type: 2, style: 5, label: "Open Sharpen", url: webUrl("/") },
    ],
  },
];

/** The control of a refusal: My games in a server, the web app in a direct message. */
export const refusalRows = (dm: boolean): MessageRows =>
  dm
    ? dmRows()
    : [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 2,
              label: "My games",
              custom_id: "tm:me:-:my-games",
            },
          ],
        },
      ];

/** The one message to the person who added Sharpen to a server. */
import { name, press, sentence } from "../discord/parts";
import { publicUrl } from "../hosts";
import type { Module } from "./module";
import { readOnboarding, setupOffered } from "./onboarding";

export const welcomeOffered = (storage: DurableObjectStorage) =>
  setupOffered(
    readOnboarding(storage),
    storage.kv.get("settings") !== undefined,
  );

/** The link carries no secret: the set-up page asks who is signed in. */
export const welcomeMessage = (
  server: string | null,
  guildId: string,
  origin: string,
) =>
  sentence({
    say: `${server ? `${name(server)}: ` : ""}Sharpen is in. Which club plays here?`,
    note: "It takes the club, a channel, a role to ring and the Captains. Until then nothing is posted.",
    buttons: [
      press(
        "finish",
        new URL(publicUrl(`/setup?guild=${guildId}`, origin), origin).href,
      ),
    ],
  });

/** Notices of the core go out with every module off. */
export const CORE_NOTICES: Pick<
  Module,
  "enabled" | "noticeReady" | "noticeDone" | "noticeSent" | "noticeEdit"
> = {
  enabled: () => true,
  noticeReady: ({ storage }) => (welcomeOffered(storage) ? "send" : "drop"),
};

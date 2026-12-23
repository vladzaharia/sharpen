/** What a player reads about their own slot. */
import { HOLLOW_CHANGE_DETAIL, HOLLOW_CHANGE_RULE } from "../copy";
import { type Buttons, only, press, sentence, ticket } from "../discord/parts";
import { escapeMarkdown } from "../discord-layout";
import { hollowSize, hollowWords, textEmoji } from "../emojis";
import { phase, type Reservation, type SessionConfig } from "../model";
import type { Message } from "../protocol";

/** "In and back": the slot, its hollow, and what can still be done with it. */
export function slotCard(
  config: SessionConfig,
  reservation: Pick<
    Reservation,
    "slot" | "hollow_id" | "hollow_change" | "completed_at"
  >,
  messageUrl?: string,
): Message {
  const length = (config.slotMinutes ?? 5) * 60;
  const time = config.startsAt + reservation.slot * length;
  const now = Math.floor(Date.now() / 1000);
  const done = !!reservation.completed_at;
  const hollow = reservation.hollow_id ?? "radius-1_2";
  const buttons = [
    ...(!done && phase(config, now) !== "closed"
      ? [press("change", `sharpen:change:${config.id}`)]
      : []),
    ...(!done &&
    !config.cancelled &&
    now < (config.cancellationCloseAt ?? config.startsAt)
      ? [press("giveup", `sharpen:cancel:${config.id}`)]
      : []),
    ...(messageUrl ? [press("session", messageUrl)] : []),
  ];
  return ticket({
    say: done
      ? "Your skates are sharpened"
      : `Skates in at <t:${time}:t>, back ${reservation.hollow_change ? "after the last pair" : `at <t:${time + length}:t>`}`,
    facts: [
      hollowWords(hollow),
      !!reservation.hollow_change &&
        `${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE}`,
      `${textEmoji("blade")} Slot ${reservation.slot + 1} on <t:${time}:D>, ${escapeMarkdown(config.description)}`,
    ],
    ...(buttons.length && { buttons: buttons as unknown as Buttons }),
  });
}

/** Asked before a hollow other than the one on the skates is reserved. */
export function changeCheck(
  from: string | null | undefined,
  to: string,
  yes: string,
  back: string,
): Message {
  return ticket({
    say: from
      ? `Change from ${hollowSize(from)} to ${hollowSize(to)}?`
      : `Take ${hollowSize(to)}?`,
    note: HOLLOW_CHANGE_DETAIL,
    buttons: [press("sure", yes), press("back", back)],
  });
}

export function slotCancelled(config: SessionConfig, slot: number): Message {
  const time = config.startsAt + slot * (config.slotMinutes ?? 5) * 60;
  const sessions = press("sessions", "sharpen:upcoming");
  return only(
    sentence({
      mark: "cancel",
      say: `Your <t:${time}:t> slot is cancelled`,
      note: "Somebody else can have it now",
      buttons:
        phase(config, Math.floor(Date.now() / 1000)) === "closed"
          ? [sessions]
          : [press("reserve", `sharpen:reserve:${config.id}`), sessions],
    }),
  );
}

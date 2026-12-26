/** What a player hears in a direct message about their skates and their requests. */
import { clock } from "../core/game-clock";
import { type Buttons, only, press, sentence, ticket } from "../discord/parts";
import { escapeMarkdown, escapeText } from "../discord-layout";
import { hollowSize } from "../emojis";
import type { SessionConfig } from "../model";
import type { Message } from "../protocol";
import { LEFT } from "../team/coaching/forget";
import { myGamesId } from "../team/my-games";
import {
  beforeNote,
  capital,
  dayAndTime,
  hollowFact,
  pairPicture,
  type SessionPlace,
  sessionDay,
} from "./words";

const now = () => Math.floor(Date.now() / 1000);
const others = (guildId: string) =>
  press("sessions", `sharpen:dm:${guildId}:-:sessions`);
/** A direct message says which club speaks. */
const from = (club: string | undefined, say: string) =>
  club ? `${escapeMarkdown(club)}: ${say}` : capital(say);
const browse = (guildId: string) =>
  press("browse", `sharpen:dm:${guildId}:-:browse`);
/** Books the session from the direct message; with none open, the way to the others. */
const slotIn = (guildId: string, session?: { id: string }) =>
  session
    ? press("reserve", `sharpen:dm:${guildId}:${session.id}:slot`)
    : others(guildId);

export const cancelledNotice = (
  config: SessionConfig,
  place: SessionPlace,
  club: string | undefined,
  slot: { at: number; hollow: string; by?: string },
  url: string,
  guildId: string,
): Message => {
  const day = sessionDay(slot.at, now(), place.zone);
  const when = `${clock(slot.at, place.zone)} slot ${/^to/.test(day) ? day : `on ${day}`}`;
  return ticket({
    face: pairPicture(slot.hollow, slot.at, place.zone, "Cancelled", "off"),
    say: from(
      club,
      slot.by
        ? `${escapeMarkdown(slot.by)} cancelled your ${when}`
        : `your ${when} is cancelled`,
    ),
    note: beforeNote(config, place),
    buttons: [others(guildId), press("session", url)],
  });
};

export const settledNotice = (
  zone: string,
  club: string | undefined,
  work: {
    done: boolean;
    at: number;
    hollow: string;
    passes?: number | null;
    by?: string;
  },
  url: string,
  /** `next`: whether there is a Next to go to. */
  to: { guildId: string; next: boolean },
): Message =>
  ticket({
    face: pairPicture(
      work.hollow,
      work.at,
      zone,
      work.done ? "Sharpened" : "Not sharpened",
      work.done ? "done" : "off",
    ),
    say: from(
      club,
      work.done
        ? "your skates are done. Come and get them"
        : `your skates were not sharpened${work.by && work.by !== LEFT ? `. Ask <@${work.by}> why` : ""}`,
    ),
    facts: work.done
      ? [
          hollowFact(
            work.hollow,
            work.passes
              ? `, ${work.passes} ${work.passes === 1 ? "pass" : "passes"} per blade`
              : "",
          ),
        ]
      : [],
    buttons: work.done
      ? ([
          press("past", `sharpen:dm:${to.guildId}:0:history`),
          ...(to.next
            ? [press("next", myGamesId({ dm: true, guildId: to.guildId }))]
            : []),
        ] as unknown as Buttons)
      : [press("session", url), others(to.guildId)],
  });

/** A hollow that was asked for can be reserved. `session`: the next one with a free slot. */
export const hollowHere = (
  hollow: string,
  zone: string,
  club: string | undefined,
  guildId: string,
  session?: { at: number; id: string },
): Message =>
  ticket({
    ...(session && {
      face: pairPicture(hollow, session.at, zone, "You asked for it"),
    }),
    say: from(
      club,
      `${hollowSize(hollow)} is here${session ? `. Next sharpening ${dayAndTime(session.at, now(), zone)}` : ""}`,
    ),
    buttons: [slotIn(guildId, session), browse(guildId)] as Buttons,
  });

/** A dismissed request says who to ask: whose reason it is, or their name alone. */
export const requestAnswered = (
  hollow: string,
  outcome: "resolved" | "dismissed",
  club: string | undefined,
  guildId: string,
  session?: { id: string },
  { by, reason }: { by?: string; reason?: string } = {},
): Message =>
  sentence({
    ...(outcome === "resolved" && { mark: "complete" as const }),
    say: from(
      club,
      `your request for ${hollowSize(hollow)} ${outcome === "resolved" ? "is done" : "was dismissed"}`,
    ),
    ...(outcome === "dismissed" &&
      (by || reason) && {
        note: reason
          ? `${by ? `${escapeMarkdown(by)}: ` : ""}${escapeText(reason)}`
          : `Ask ${escapeMarkdown(by ?? "")}`,
      }),
    buttons:
      outcome === "resolved"
        ? [slotIn(guildId, session), browse(guildId)]
        : [
            browse(guildId),
            press("askhollow", `sharpen:dm:${guildId}:-:request`),
          ],
  });

/** What a request made from a direct message is answered with there. */
export const requestKept = (hollow: string, guildId: string): Message =>
  only(
    sentence({
      mark: "complete",
      say: `You asked for ${hollowSize(hollow)}`,
      buttons: [others(guildId), browse(guildId)],
    }),
  );

/** What the finished message becomes when the pair goes back to the bench. */
export const notDoneYet = (
  zone: string,
  club: string | undefined,
  pair: { at: number; hollow: string; by?: string },
  url: string,
): Message =>
  ticket({
    face: pairPicture(pair.hollow, pair.at, zone, "Not done yet"),
    say: from(
      club,
      `not yet, your skates are still ${pair.by ? `with ${escapeMarkdown(pair.by)}` : "being worked on"}`,
    ),
    note: "A message comes when they are done",
    buttons: [press("session", url)],
  });

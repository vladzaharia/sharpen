import { hex } from "../bytes";
import { COMPONENTS_V2 } from "../discord-layout";
import type { Message } from "../protocol";
import type { Board, Duty, Votes } from "./faces/board";
import type { Season } from "./faces/season";
import type { Pair, Rack, Ring, Swap, Tally } from "./faces/sharpening";
import type { DoneWorkout, Drill, ExerciseSet } from "./faces/training";

/** Changes when a face is drawn differently, so kept pictures are drawn again. */
const ART_VERSION = 6;
export const PICTURE_FILE = "ticket.png";
/** The file of a message's first, second, … picture. */
export const pictureFile = (at: number) =>
  at ? `ticket-${at + 1}.png` : PICTURE_FILE;
/** What the picture says to a reader who cannot see it, as long as Discord takes it. */
export const described = (spec: { alt: string }) => spec.alt.slice(0, 1024);
export const MOVING_FILE = "ticket.gif";

export type PictureLogo = {
  hash: string;
  from: "team" | "league";
  provider?: string;
};
export type PictureClub = {
  name: string;
  short: string;
  /** Without colours of its own, a club takes its logo's. */
  primary?: string;
  secondary?: string;
  logo?: PictureLogo;
};
export type GamePicture = {
  us: PictureClub;
  them?: PictureClub;
  what?: string;
  day: string;
  date: string;
  month: string;
  time: string;
  rink: string;
  /** The building, where the rink has a name of its own in it. */
  arena?: string;
  /** The second game's time, where two clash. */
  other?: string;
  /** On his own ticket: his name, number, place and sweater. */
  who?: string;
  number?: string;
  word?: string;
  kit?: "dark" | "light" | "club";
  /** Who is missing or was found, and the place a missing skater plays. */
  seat?: "goalie" | "skater";
  place?: string;
  /** The ask to one person: the word across the face is theirs, and so is the empty sweater. */
  asked?: boolean;
  /** The locker room as the rink writes it. */
  room?: string;
  /** What stands across the Moved face instead of the time: the new rink. */
  big?: string;
  /** When the players are to be dressed, beside the room. */
  dressed?: string;
  /** The score of a game that is over, and how it ended where not in the three periods. */
  ours?: number;
  theirs?: number;
  how?: "overtime" | "shootout";
};
export type DayPart = "morning" | "afternoon" | "evening";
export type WeekPicture = {
  kind: "stick-puck" | "drop-in";
  /** Seven days: the next with ice, another with ice, over, or none to go to. */
  days: {
    day: string;
    date: string;
    ice: "next" | "open" | "over" | "none";
    /** When there is ice that day, each part once, in the day's order. */
    parts: DayPart[];
  }[];
};
/** The faces of one game. */
export type GameSpec = {
  face:
    | "announced"
    | "moved"
    | "cancelled"
    | "postponed"
    | "clash"
    | "yours"
    | "time"
    | "hole"
    | "filled"
    | "room"
    | "started"
    | "final";
  alt: string;
  data: GamePicture;
};
/** What a picture shows: plain JSON, never bytes and never an address. */
export type PictureSpec =
  | GameSpec
  | { face: "week"; alt: string; data: WeekPicture }
  | { face: "rack"; alt: string; data: Rack }
  | { face: "pair"; alt: string; data: Pair }
  | { face: "swap"; alt: string; data: Swap }
  | { face: "tally"; alt: string; data: Tally }
  | { face: "drill"; alt: string; data: Drill & { us: PictureClub } }
  | { face: "workout"; alt: string; data: DoneWorkout & { us: PictureClub } }
  | { face: "set"; alt: string; data: ExerciseSet & { us: PictureClub } }
  | {
      face: "sweater";
      alt: string;
      data: {
        us: PictureClub;
        who?: string;
        number?: string;
        /** The front, with the letter a Captain or Alternate wears. */
        letter?: "A" | "C";
        /** Nobody wears it yet: the word on the dashed one. */
        open?: string;
      };
    }
  | { face: "crest"; alt: string; data: { them: PictureClub } }
  | {
      face: "season";
      alt: string;
      data: Omit<Season, "us"> & { us: PictureClub };
    }
  | { face: "duty"; alt: string; data: Omit<Duty, "us"> & { us: PictureClub } }
  | {
      face: "votes";
      alt: string;
      data: Omit<Votes, "us"> & { us: PictureClub };
    }
  | {
      face: "board";
      alt: string;
      data: Omit<Board, "us"> & { us: PictureClub };
    }
  | { face: "ring"; alt: string; data: Ring }
  | {
      face: "play";
      alt: string;
      data: Omit<Drill, "stub"> & { us: PictureClub };
    };

export async function pictureKey(spec: PictureSpec): Promise<string> {
  const text = JSON.stringify([ART_VERSION, spec.face, spec.data]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return hex(new Uint8Array(digest));
}

type Parts = NonNullable<Message["components"]>;
/** The payload Discord gets: no specs, and no gallery that names a file which does not go with it, in a card neither. */
export function outgoing(
  message: Message,
  /** The names of the files that go; true is the first picture alone. */
  files: boolean | readonly string[],
): Message {
  const { pictures, ...payload } = message;
  if (!pictures || !((payload.flags ?? 0) & COMPONENTS_V2)) return payload;
  const sent = files === true ? [PICTURE_FILE] : files || [];
  const missing = new Set(
    pictures
      .map((_, at) => pictureFile(at))
      .filter((name) => !sent.includes(name))
      .map((name) => `attachment://${name}`),
  );
  const still = `attachment://${PICTURE_FILE}`;
  // The moving picture stands where the first one would.
  const moving = sent.includes(MOVING_FILE);
  if (moving) missing.delete(still);
  const shown = (parts: Parts): Parts =>
    parts.flatMap((part): Parts => {
      if (part.type === 17)
        return [
          {
            ...part,
            components: shown(part.components as Parts),
          } as typeof part,
        ];
      if (part.type === 12) {
        if (part.items.some(({ media }) => missing.has(media.url))) return [];
        if (!moving) return [part];
        return [
          {
            ...part,
            items: part.items.map((item) =>
              item.media.url === still
                ? { ...item, media: { url: `attachment://${MOVING_FILE}` } }
                : item,
            ),
          },
        ];
      }
      // Words beside a picture stay without it.
      if (
        part.type === 9 &&
        part.accessory.type === 11 &&
        missing.has(part.accessory.media.url)
      )
        return part.components;
      return [part];
    });
  return {
    ...payload,
    components: payload.components && shown(payload.components),
  };
}

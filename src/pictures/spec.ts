import { hex } from "../bytes";
import { COMPONENTS_V2 } from "../discord-layout";
import type { Message } from "../protocol";
import type { Board, Duty, Votes } from "./faces/board";
import type { Season } from "./faces/season";
import type { Pair, Rack, Ring, Swap, Tally } from "./faces/sharpening";
import type { DoneWorkout, Drill, ExerciseSet } from "./faces/training";

/** Changes when a face is drawn differently, so kept pictures are drawn again. */
const ART_VERSION = 5;
export const PICTURE_FILE = "ticket.png";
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
  kit?: "dark" | "light";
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
export type WeekPicture = {
  us: PictureClub;
  kind: "stick-puck" | "drop-in";
  rink: string;
  /** Seven days. A day that is over keeps its place and shows no times. */
  days: {
    day: string;
    date: string;
    today?: boolean;
    over?: boolean;
    times: { at: string; pm: boolean; full?: boolean; goalie?: boolean }[];
  }[];
  /** Where two or more of the club go: the day, the time in it, their numbers, and whether the net is empty. */
  meet: { on: number; time: number; numbers: string[]; hole?: boolean }[];
  /** What the stub says. */
  next: { day: string; date: string };
  /** The next time, "Sat 12:30 PM", which stands large under a week with more times than fit. */
  soon?: string;
  /** Instead of the times, when there are none. */
  word?: string;
  /** The rink's times cannot be read. */
  unread?: boolean;
  /** The day under which an empty sweater hangs while no two go. */
  wait?: number;
  /** Every time is full. */
  out?: boolean;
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

/** The payload Discord gets: no specs, and no gallery that names a file which does not go with it. */
export function outgoing(
  message: Message,
  drawn: boolean,
  /** The name the picture's file goes under. */
  name = PICTURE_FILE,
): Message {
  const { pictures, ...payload } = message;
  if (pictures && drawn && name !== PICTURE_FILE)
    return {
      ...payload,
      components: payload.components?.map((part) =>
        part.type === 12
          ? {
              ...part,
              items: part.items.map((item) =>
                item.media.url === `attachment://${PICTURE_FILE}`
                  ? { ...item, media: { url: `attachment://${name}` } }
                  : item,
              ),
            }
          : part,
      ),
    };
  if (!pictures || drawn || !((payload.flags ?? 0) & COMPONENTS_V2))
    return payload;
  const file = `attachment://${PICTURE_FILE}`;
  return {
    ...payload,
    components: payload.components?.flatMap((part) => {
      if (
        part.type === 12 &&
        part.items.some(({ media }) => media.url === file)
      )
        return [];
      // Words beside a picture stay without it.
      if (
        part.type === 9 &&
        part.accessory.type === 11 &&
        part.accessory.media.url === file
      )
        return part.components;
      return [part];
    }),
  };
}

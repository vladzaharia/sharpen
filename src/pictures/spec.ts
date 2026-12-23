import { hex } from "../bytes";
import { COMPONENTS_V2 } from "../discord-layout";
import type { Message } from "../protocol";

/** Changes when a face is drawn differently, so kept pictures are drawn again. */
const ART_VERSION = 1;
export const PICTURE_FILE = "ticket.png";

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
/** What a picture shows: plain JSON, never bytes and never an address. */
export type PictureSpec = {
  face: "announced" | "moved" | "clash" | "yours";
  alt: string;
  data: {
    us: PictureClub;
    them?: PictureClub;
    what?: string;
    day: string;
    date: string;
    month: string;
    time: string;
    rink: string;
    /** The second game's time, where two clash. */
    other?: string;
    /** On his own ticket: his name, number, place and sweater. */
    who?: string;
    number?: string;
    word?: string;
    kit?: "dark" | "light";
  };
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
export function outgoing(message: Message, drawn: boolean): Message {
  const { pictures, ...payload } = message;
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

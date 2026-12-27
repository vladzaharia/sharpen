// The only file that knows the renderer. The wasm module is started at the
// first drawing and kept for the life of the isolate.

import { WorkerEntrypoint } from "cloudflare:workers";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import wasm from "@resvg/resvg-wasm/index_bg.wasm";
import { type Club, chroma, type Logo } from "./draw";
import { announced } from "./faces/announced";
import { board, duty, votes } from "./faces/board";
import { clash } from "./faces/clash";
import { final } from "./faces/final";
import { moved } from "./faces/moved";
import { filled, hole, room, started, time } from "./faces/night";
import { cancelled, postponed } from "./faces/off";
import { season } from "./faces/season";
import { pair, rack, ring, swap, tallied } from "./faces/sharpening";
import { crest, sweaterBack } from "./faces/sweater";
import { doneWorkout, drill, exerciseSet, play } from "./faces/training";
import { day, week } from "./faces/week";
import { yours } from "./faces/yours";
import { type Frame, gif, TEAR_FRAMES } from "./gif";
import type { PictureClub, PictureSpec } from "./spec";

export const PICTURE_WIDTH = 1020;
/** A moving picture is narrower: every frame costs time and bytes. */
export const MOVING_WIDTH = 680;
export const MOVING_BYTES = 1_000_000;

/** A logo that was read, before anything is known of its colours. */
export type LogoImage = Omit<Logo, "tones" | "rim">;

let ready: Promise<void> | undefined;
const start = () => {
  ready ??= initWasm(wasm).catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
};

async function raster<T>(
  svg: string,
  width: number,
  read: (image: {
    asPng(): Uint8Array;
    pixels: Uint8Array;
    width: number;
    height: number;
  }) => T,
): Promise<T> {
  await start();
  const renderer = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { loadSystemFonts: false },
  });
  try {
    const image = renderer.render();
    try {
      return read(image);
    } finally {
      image.free();
    }
  } finally {
    renderer.free();
  }
}

type Tally = Map<number, [number, number, number, number]>;
const tally = (found: Tally, [r, g, b]: [number, number, number]) => {
  const bucket = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
  const sum = found.get(bucket) ?? [0, 0, 0, 0];
  found.set(bucket, [sum[0] + r, sum[1] + g, sum[2] + b, sum[3] + 1]);
};
/** The colours that cover most of what was counted, the largest first. */
function covering(found: Tally): string[] {
  const seen = [...found.values()].reduce((sum, [, , , n]) => sum + n, 0);
  const tones: string[] = [];
  let covered = 0;
  for (const [r, g, b, n] of [...found.values()].sort((a, b) => b[3] - a[3])) {
    if (covered >= seen * 0.9 || tones.length === 4) break;
    covered += n;
    tones.push(
      `#${[r, g, b]
        .map((v) =>
          Math.round(v / n)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")}`,
    );
  }
  return tones;
}

/** The colours that cover most of a logo, none when nothing of it can be seen, and the one of its outline. */
function logoTones(href: string, w: number, h: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><image width="${w}" height="${h}" href="${href}"/></svg>`;
  return raster(svg, 64, ({ pixels, width }) => {
    const all: Tally = new Map();
    const outline: Tally = new Map();
    const alphaAt = (i: number) => pixels[i + 3] ?? 255;
    for (let i = 0; i + 3 < pixels.length; i += 4) {
      const alpha = alphaAt(i);
      if (alpha < 200) continue;
      // The pixels come premultiplied.
      const color = [0, 1, 2].map((c) =>
        Math.min(255, Math.round(((pixels[i + c] as number) * 255) / alpha)),
      ) as [number, number, number];
      tally(all, color);
      const around = [i - 4, i + 4, i - width * 4, i + width * 4];
      if (around.some((at) => alphaAt(at) < 200)) tally(outline, color);
    }
    return { tones: covering(all), rim: covering(outline)[0] };
  });
}

const club = (of: PictureClub, logos: Map<string, Logo>): Club => {
  const logo = of.logo && logos.get(of.logo.hash);
  // A logo's own colour is the club's, not the white or black round it.
  const own = logo?.tones.find((tone) => chroma(tone) > 0.05) ?? logo?.tones[0];
  return {
    name: of.name,
    short: of.short,
    primary: of.primary ?? own ?? "#5b6871",
    secondary: of.primary
      ? of.secondary
      : logo?.tones.find((tone) => tone !== own),
    logo,
  };
};

/** The picture of a spec, as SVG. */
function drawn(
  spec: PictureSpec,
  logos: Map<string, Logo>,
  at?: number,
): string {
  switch (spec.face) {
    case "week":
      return week({ ...spec.data, us: club(spec.data.us, logos) }, spec.alt);
    case "day":
      return day({ ...spec.data, us: club(spec.data.us, logos) }, spec.alt);
    case "rack":
      return rack(spec.data, spec.alt);
    case "pair":
      return pair(spec.data, spec.alt);
    case "swap":
      return swap(spec.data, spec.alt);
    case "tally":
      return tallied(spec.data, spec.alt);
    case "drill":
      return drill(spec.data, club(spec.data.us, logos), spec.alt);
    case "workout":
      return doneWorkout(spec.data, club(spec.data.us, logos), spec.alt);
    case "set":
      return exerciseSet(spec.data, club(spec.data.us, logos), spec.alt);
    case "sweater":
      return sweaterBack(
        { ...spec.data, us: club(spec.data.us, logos) },
        spec.alt,
      );
    case "crest":
      return crest(club(spec.data.them, logos), spec.alt);
    case "season":
      return season({ ...spec.data, us: club(spec.data.us, logos) }, spec.alt);
    case "duty":
      return duty({ ...spec.data, us: club(spec.data.us, logos) }, spec.alt);
    case "votes":
      return votes({ ...spec.data, us: club(spec.data.us, logos) }, spec.alt);
    case "board":
      return board({ ...spec.data, us: club(spec.data.us, logos) }, spec.alt);
    case "ring":
      return ring(spec.data, spec.alt);
    case "play":
      return play(spec.data, club(spec.data.us, logos), spec.alt);
  }
  const { us, them, ...when } = spec.data;
  const game = {
    ...when,
    us: club(us, logos),
    them: them && club(them, logos),
  };
  switch (spec.face) {
    case "clash":
      return clash(
        { club: game.us, time: when.time },
        { club: game.them ?? game.us, time: when.other ?? when.time },
        spec.alt,
      );
    case "yours":
      return yours(
        { ...game, word: when.word ?? "", kit: when.kit ?? "dark" },
        spec.alt,
      );
    case "moved":
      return moved(game, spec.alt);
    case "cancelled":
      return cancelled(game, spec.alt);
    case "postponed":
      return postponed(game, spec.alt);
    case "announced":
      return announced(game, spec.alt);
    case "time":
      return time(game, spec.alt);
    case "hole":
      return hole(game, spec.alt);
    case "filled":
      return filled(game, spec.alt);
    case "room":
      return room(game, spec.alt);
    case "started":
      return started(game, spec.alt);
    case "final":
      return final(
        { ...game, ours: when.ours ?? 0, theirs: when.theirs ?? 0 },
        spec.alt,
        at,
      );
  }
}

async function logosOf(images: Map<string, LogoImage>) {
  const logos = new Map<string, Logo>();
  for (const [hash, image] of images) {
    const found = await logoTones(image.href, image.w, image.h);
    if (found.tones.length) logos.set(hash, { ...image, ...found });
  }
  return logos;
}

/** `images` holds the readable logos of the spec's clubs by their hash. */
export async function drawPicture(
  spec: PictureSpec,
  images: Map<string, LogoImage> = new Map(),
): Promise<Uint8Array> {
  const logos = await logosOf(images);
  return raster(drawn(spec, logos), PICTURE_WIDTH, (image) => image.asPng());
}

/** The final's ticket tearing once, as a GIF that rests on its last frame. */
export async function drawMoving(
  spec: PictureSpec,
  images: Map<string, LogoImage> = new Map(),
): Promise<Uint8Array> {
  const logos = await logosOf(images);
  const frames: Frame[] = [];
  let width = 0;
  let height = 0;
  for (const { at, delay } of TEAR_FRAMES)
    await raster(drawn(spec, logos, at), MOVING_WIDTH, (image) => {
      ({ width, height } = image);
      frames.push({ pixels: image.pixels, delay });
    });
  const bytes = gif(frames, width, height);
  if (bytes.length > MOVING_BYTES)
    throw new Error("The moving picture is too large");
  return bytes;
}

/**
 * Drawing runs here, outside the server's Durable Object, so that a picture which
 * is slow or too large costs no one else their turn. Nothing is kept or read.
 */
export class Pictures extends WorkerEntrypoint {
  draw(spec: PictureSpec, images: Map<string, LogoImage>) {
    return drawPicture(spec, images);
  }
  move(spec: PictureSpec, images: Map<string, LogoImage>) {
    return drawMoving(spec, images);
  }
}

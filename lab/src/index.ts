import { WorkerEntrypoint } from "cloudflare:workers";
import type {
  Answer,
  Networks,
  Word,
} from "../../src/team/coaching/places/networks";
import type {
  RatingCount,
  RatingRow,
} from "../../src/team/coaching/rating-row";
import type {
  Handed,
  SavedGame,
  Wanted,
} from "../../src/team/coaching/saved-sheet";
import { doors, isDoor } from "./doors";
import {
  HoneLab,
  type Learned,
  MAX_PART,
  type ServerRemoved,
  sendPart,
} from "./lab";
import { LabRunner } from "./runner";
import {
  type FilmAt,
  handedSheet,
  id,
  type Piece,
  Refusal,
  rating,
  savedGame,
  serverId,
  several,
  whole,
} from "./shape";

export type { FilmAt, Learned, Piece };
export { HoneLab, LabRunner, MAX_PART };

export interface Env {
  HONE_LAB: DurableObjectNamespace<HoneLab>;
  FILMS: R2Bucket;
  LAB_KEY: string;
  LAB_RUNNERS: DurableObjectNamespace<LabRunner>;
  /** Networks under their SHA-256. */
  HONE_WEIGHTS: R2Bucket;
  /** The film program this store hands work to. Empty: none. */
  HONE_PACKAGE: string;
  /** The SHA-256 of the key of a machine of our own. Without it that machine's doors are shut. */
  LAB_MINI_KEY_HASH?: string;
}

/** Put in by the build (version.ts): which version is online. */
declare const LAB_VERSION: string;

/** What the app calls when it deletes a server. A binding to this can delete and nothing else: it reads no film. */
export class ServerRemoval extends WorkerEntrypoint<Env> {
  async remove(server: string): Promise<ServerRemoved> {
    return this.env.HONE_LAB.getByName("lab").removeServer(serverId(server));
  }
}

// Not a method of `Saving`, where the app could call it.
const storeOf = (env: Env) => env.HONE_LAB.getByName("lab");

/**
 * What the app calls to send the thumbs on Hone+'s answers, to take them back, and to see their sums. It gives back no
 * row, server or film. Every public method can be called, so there is no other one.
 */
export class Ratings extends WorkerEntrypoint<Env> {
  /** At most 200. A known id replaces its row. `kept` names the ones stored. */
  async put(server: string, rows: RatingRow[]): Promise<{ kept: string[] }> {
    // Checked here: what the store throws does not come back through a binding cleanly.
    const checked = several(rows, 200).map(rating);
    return storeOf(this.env).putRatings(serverId(server), checked);
  }

  /** At most 200. An id the store does not have is no error. */
  async drop(server: string, ids: string[]): Promise<void> {
    const known = several(ids, 200).map(id);
    await storeOf(this.env).dropRatings(serverId(server), known);
  }

  async counts(): Promise<RatingCount[]> {
    return storeOf(this.env).countRatings();
  }
}

/**
 * What the app calls to hand in the season's numbers of both teams of a saved league game. It names its own games, and
 * learns of those alone whether their numbers are missing here. Every public method can be called, so there is no
 * other one.
 */
export class Sheets extends WorkerEntrypoint<Env> {
  /** How many films of league games lack their numbers, and which of these games, by place, they are. At most 500. */
  async wants(games: SavedGame[]): Promise<Wanted> {
    return storeOf(this.env).wantsSheets(several(games, 500).map(savedGame));
  }

  /** Sheets of these games, by place. A second one replaces the first, and one without film is let go. */
  async put(games: SavedGame[], sheets: Handed[]): Promise<void> {
    const known = several(games, 500).map(savedGame);
    const handed = several(sheets, 500).map(handedSheet);
    await storeOf(this.env).putSheets(known, handed);
  }
}

/**
 * What the app calls to save film and to read it for a review. A binding to this cannot list, delete, change a
 * purpose or read the log. Every public method can be called, so there is no other one.
 */
export class Saving extends WorkerEntrypoint<Env> {
  begin(film: FilmAt) {
    return storeOf(this.env).beginPieces(film);
  }

  piece(film: FilmAt, piece: Piece) {
    return storeOf(this.env).piece(film, piece);
  }

  /** One part of a piece, `MAX_PART` long but the last. Its etag, or an error with the store's word. */
  async part(
    token: string,
    number: number,
    body: ReadableStream,
  ): Promise<string> {
    const to = await storeOf(this.env).partOf(token, number);
    if (to.state === "refused") throw new Error(to.why);
    // A stream has lost its length on the way here, and the bucket needs it.
    const { etag } = await sendPart(
      this.env.FILMS,
      to.key,
      to.upload,
      number,
      body.pipeThrough(new FixedLengthStream(to.length)),
    );
    return etag;
  }

  finish(token: string, etags: string[]) {
    return storeOf(this.env).finishPiece(token, etags);
  }

  done(film: FilmAt) {
    return storeOf(this.env).done(film);
  }

  look(film: FilmAt) {
    return storeOf(this.env).look(film);
  }

  /** The bytes of one piece of a saved film, or those of a range of it. */
  async read(
    film: FilmAt,
    at: number,
    range?: { offset: number; length: number },
  ): Promise<ReadableStream> {
    const part = range && {
      offset: whole(range.offset, 0, Number.MAX_SAFE_INTEGER),
      length: whole(range.length, 1, Number.MAX_SAFE_INTEGER),
    };
    const found = await storeOf(this.env).readable(film, at, !part?.offset);
    if (found.state === "refused") throw new Error(found.why);
    const object = await this.env.FILMS.get(found.key, { range: part });
    if (!object) throw new Error("not_found");
    return object.body;
  }
}

/** What the app calls to show how far the lessons are, and which networks are live: numbers, hashes and fixed words. Every public method can be called. */
export class Learning extends WorkerEntrypoint<Env> implements Networks {
  async networks(said: Word): Promise<Answer> {
    return storeOf(this.env).networks(said);
  }

  async now(): Promise<Learned> {
    return storeOf(this.env).learned();
  }
}

const MAX_JSON = 100_000;

const digest = (value: string) =>
  crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

async function allowed(request: Request, env: Env): Promise<boolean> {
  if (!env.LAB_KEY || env.LAB_KEY.length < 32) return false;
  const given = request.headers.get("Authorization") ?? "";
  return crypto.subtle.timingSafeEqual(
    await digest(given),
    await digest(`Bearer ${env.LAB_KEY}`),
  );
}

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const sized = (request: Request, max: number) => {
  const length = request.headers.get("Content-Length") ?? "";
  if (!/^\d+$/.test(length)) throw new Refusal("bad_request", 400);
  return whole(Number(length), 1, max);
};

async function answer(request: Request, env: Env): Promise<Response> {
  const lab = env.HONE_LAB.getByName("lab");
  const path = new URL(request.url).pathname.split("/").slice(1);

  // A game is far larger than one request may be, so it arrives in parts.
  if (request.method === "PUT" && path[0] === "part" && path.length === 4) {
    sized(request, MAX_PART);
    const film = id(path[1]);
    const file = id(path[2]);
    const number = whole(Number(path[3]), 1, 1000);
    const { status, body } = await lab.run("part", { film, file });
    if (status !== 200) return reply(body, status);
    const { upload } = body as { upload: string };
    const key = `${film}/${file}`;
    return reply(
      await sendPart(env.FILMS, key, upload, number, request.body ?? ""),
    );
  }

  if (request.method !== "POST" || path.length !== 1)
    throw new Refusal("not_found", 404);
  sized(request, MAX_JSON);
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    throw new Refusal("bad_request", 400);
  }
  const { status, body } = await lab.run(path[0] ?? "", input);
  if (path[0] !== "open" || status !== 200) return reply(body, status);
  const { film, file } = body as { film: string; file: string };
  const object = await env.FILMS.get(`${film}/${file}`);
  if (!object) throw new Refusal("not_found", 404);
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(object.size),
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (isDoor(pathname)) return doors(request, env);
    if (!(await allowed(request, env)))
      return new Response(null, {
        status: 401,
        headers: { "Lab-Version": LAB_VERSION },
      });
    try {
      return await answer(request, env);
    } catch (error) {
      if (error instanceof Refusal)
        return reply({ error: error.code }, error.status);
      console.error("lab_failed");
      return reply({ error: "failed" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

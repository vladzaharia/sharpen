import type { FilmAt, Piece } from "../../../lab/src/shape";

export type { FilmAt, Piece };

/** Seconds a stored piece may miss at each end of its half hour: `GAP` in lab/src/lab.ts, held equal by a test. */
export const pieceGap = 5;

type Refused = { state: "refused"; why: string };
/** What the app may ask the private store: `Saving` in lab/src/index.ts, whose own types are lost over two calls. */
export type FilmStore = {
  begin(film: FilmAt): Promise<{ state: "open" | "saved" } | Refused>;
  piece(
    film: FilmAt,
    piece: Piece,
  ): Promise<{ state: "have" } | { state: "upload"; token: string } | Refused>;
  part(token: string, number: number, body: ReadableStream): Promise<string>;
  finish(
    token: string,
    etags: string[],
  ): Promise<{ state: "have" | "again" } | Refused>;
  done(film: FilmAt): Promise<{ state: "saved" } | Refused>;
  look(
    film: FilmAt,
  ): Promise<{ state: "saved" | "saving" | "no"; pieces: Piece[] }>;
  read(
    film: FilmAt,
    at: number,
    range?: { offset: number; length: number },
  ): Promise<ReadableStream>;
};

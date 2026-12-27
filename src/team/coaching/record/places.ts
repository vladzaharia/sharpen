// A film is large and the server has one memory: how many of them figures hold at once, over all who ask.

/** No place: to be asked again later. */
export class Busy extends Error {}

const atOnce = 4;
const mostWaiting = 24;
const longestWait_ms = 20_000;
/** A read that never ends gives its place back. */
const longestRead_ms = 30_000;
/** What one person may read of the records of games in an hour. */
export const readsAnHour = 900;

async function inTime<T>(work: () => Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, stop) => {
        timer = setTimeout(() => stop(new Busy()), longestRead_ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

type Turn = { of?: string; come: () => void; giveUp: () => void };
type Line = { free: number; waiting: Turn[] };

/**
 * Places for films and whatever else reads a record, and one for a season's figures. Whoever finds none waits in order. Each server's object keeps its
 * own: a promise of one object may not be waited for by another. One person holds one waiting season, so that opening
 * it again and again does not fill the line for everybody else: the newest takes the place of the one before.
 */
export class Places {
  private readonly films: Line = { free: atOnce, waiting: [] };
  private readonly seasons: Line = { free: 1, waiting: [] };

  film<T>(work: () => Promise<T>) {
    return this.take(this.films, () => inTime(work));
  }

  season<T>(of: string, work: () => Promise<T>) {
    return this.take(this.seasons, work, of);
  }

  private async take<T>(
    line: Line,
    work: () => Promise<T>,
    of?: string,
  ): Promise<T> {
    if (line.free) line.free--;
    else await this.wait(line, of);
    try {
      return await work();
    } finally {
      const next = line.waiting.shift();
      if (next) next.come();
      else line.free++;
    }
  }

  private wait(line: Line, of?: string) {
    const older = of ? line.waiting.findIndex((turn) => turn.of === of) : -1;
    const ahead = this.films.waiting.length + this.seasons.waiting.length;
    if (older < 0 && ahead >= mostWaiting) throw new Busy();
    return new Promise<void>((come, giveUp) => {
      const turn: Turn = {
        of,
        come: () => {
          clearTimeout(timer);
          come();
        },
        giveUp: () => {
          clearTimeout(timer);
          giveUp(new Busy());
        },
      };
      const timer = setTimeout(() => {
        line.waiting.splice(line.waiting.indexOf(turn), 1);
        turn.giveUp();
      }, longestWait_ms);
      if (older < 0) line.waiting.push(turn);
      else line.waiting.splice(older, 1, turn)[0]?.giveUp();
    });
  }
}

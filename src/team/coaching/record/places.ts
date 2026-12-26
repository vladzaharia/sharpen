// A film is large and the server has one memory: how many of them figures hold at once, over all who ask.

/** No place: to be asked again later. */
export class Busy extends Error {}

const atOnce = 4;
const mostWaiting = 24;
const longestWait_ms = 20_000;

type Line = { free: number; waiting: (() => void)[] };

/**
 * Places for films, and one for a season's figures. Whoever finds none waits in order. Each server's object keeps its
 * own: a promise of one object may not be waited for by another.
 */
export class Places {
  private readonly films: Line = { free: atOnce, waiting: [] };
  private readonly seasons: Line = { free: 1, waiting: [] };

  film<T>(work: () => Promise<T>) {
    return this.take(this.films, work);
  }

  season<T>(work: () => Promise<T>) {
    return this.take(this.seasons, work);
  }

  private async take<T>(line: Line, work: () => Promise<T>): Promise<T> {
    if (line.free) line.free--;
    else await this.wait(line);
    try {
      return await work();
    } finally {
      const next = line.waiting.shift();
      if (next) next();
      else line.free++;
    }
  }

  private wait(line: Line) {
    const ahead = this.films.waiting.length + this.seasons.waiting.length;
    if (ahead >= mostWaiting) throw new Busy();
    return new Promise<void>((come, giveUp) => {
      const turn = () => {
        clearTimeout(timer);
        come();
      };
      const timer = setTimeout(() => {
        line.waiting.splice(line.waiting.indexOf(turn), 1);
        giveUp(new Busy());
      }, longestWait_ms);
      line.waiting.push(turn);
    });
  }
}

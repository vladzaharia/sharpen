import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../client";
import { oneReading } from "./readings";

const later = "0123456789ab";
/** A server with one film, and the reading of it that stands. */
function server(stands = "") {
  const film = { stands, asked: [] as (string | undefined)[] };
  const moved = vi.fn();
  const readings = oneReading(
    async () =>
      new Response("{}", {
        headers: film.stands ? { "X-Replay-Making": film.stands } : {},
      }),
    moved,
  );
  /** As the server: a request without the word is one of the first reading. */
  const send = async (make?: string) => {
    film.asked.push(make);
    if ((make ?? "") !== film.stands)
      throw new ApiError("Film changed. Try again.", 409);
    return `of ${film.stands || "the first"}`;
  };
  return { film, moved, readings, send };
}
const signal = () => new AbortController().signal;
/** What a promise has come to after everything else is done. */
const settled = async (promise: Promise<unknown>) => {
  let state = "open";
  promise.then(
    () => {
      state = "answered";
    },
    () => {
      state = "refused";
    },
  );
  await vi.advanceTimersByTimeAsync(0);
  return state;
};

describe("A page of a film", () => {
  it("names the reading its index told", async () => {
    const { film, moved, readings, send } = server(later);
    await readings.open("game", signal());
    expect(await readings.ask("game", send, signal())).toBe(`of ${later}`);
    expect(film.asked).toEqual([later]);
    expect(moved).not.toHaveBeenCalled();
  });

  it("names none for the first reading", async () => {
    const { film, readings, send } = server();
    await readings.open("game", signal());
    await readings.ask("game", send, signal());
    expect(film.asked).toEqual([undefined]);
  });

  it("learns the reading where another request comes before the index", async () => {
    const { film, moved, readings, send } = server(later);
    expect(await readings.ask("game", send, signal())).toBe(`of ${later}`);
    expect(film.asked).toEqual([undefined, later]);
    expect(moved).not.toHaveBeenCalled();
  });

  it("is given a new reader when another reading took the place, and shows nothing until then", async () => {
    const { film, moved, readings, send } = server();
    await readings.open("game", signal());
    film.stands = later;
    const page = new AbortController();
    const asked = readings.ask("game", send, page.signal);
    expect(await settled(asked)).toBe("open");
    expect(moved).toHaveBeenCalledOnce();
    expect(film.asked).toEqual([undefined]);
    page.abort();
    expect(await settled(asked)).toBe("refused");
  });

  it("never mixes an answer of the first reading with the index of the next", async () => {
    const { film, moved, readings } = server();
    let answer = (_: string) => {};
    const early = readings.ask(
      "game",
      () =>
        new Promise<string>((done) => {
          answer = done;
        }),
      signal(),
    );
    film.stands = later;
    await readings.open("game", signal());
    answer("of the first");
    expect(await settled(early)).toBe("open");
    expect(moved).toHaveBeenCalledOnce();
  });

  it("does not open an index of another reading either", async () => {
    const { film, moved, readings } = server();
    await readings.open("game", signal());
    film.stands = later;
    expect(await settled(readings.open("game", signal()))).toBe("open");
    expect(moved).toHaveBeenCalledOnce();
  });

  it("sends a write once and tells its refusal", async () => {
    const { film, moved, readings, send } = server();
    await readings.open("game", signal());
    film.stands = later;
    await expect(readings.ask("game", send)).rejects.toThrow("Film changed");
    expect(film.asked).toEqual([undefined]);
    expect(moved).toHaveBeenCalledOnce();
  });

  it("keeps its reader for a refusal that has another reason", async () => {
    const { moved, readings } = server(later);
    await readings.open("game", signal());
    const send = vi.fn(() => Promise.reject(new ApiError("Taken", 409)));
    await expect(readings.ask("game", send, signal())).rejects.toThrow("Taken");
    expect(send).toHaveBeenCalledOnce();
    expect(moved).not.toHaveBeenCalled();
  });

  it("keeps the readings of two films apart", async () => {
    const { film, moved, readings, send } = server(later);
    await readings.open("game", signal());
    film.stands = "";
    await readings.open("other", signal());
    expect(await readings.ask("other", send, signal())).toBe("of the first");
    expect(moved).not.toHaveBeenCalled();
  });
});

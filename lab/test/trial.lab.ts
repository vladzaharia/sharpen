import { describe, expect, it, vi } from "vitest";
import {
  CANDIDATE,
  DAY,
  free,
  LIVE,
  NO_PUCK,
  networks,
  passed,
  ready,
  round,
  Teacher,
  turn,
} from "./games";
import { idle, learned, NOW, sha, taken } from "./machine";

const FORM = "a network for Apple's chip";
const formed = async () => ({
  [`${await sha(new TextEncoder().encode(FORM))}.coreml`]: FORM,
});
const night = (n: number) => vi.setSystemTime(NOW + n * DAY);

describe("the form of a network for Apple's chip", () => {
  it("is asked for once the round passed, and kept with it", async () => {
    await ready();
    await passed();
    const order = await turn(
      { state: "passed", bars: { misread: 0.4, tensors: 12 } },
      { ...(await formed()), "package.json": "{}" },
    );
    expect(order).toMatchObject({
      do: "form",
      round: "numbers-1",
      base: { onnx: { sha256: await sha(CANDIDATE) } },
      games: [],
      history: [],
      stock: [],
      lessons: [],
    });
    expect(order).not.toHaveProperty("open");
    const [name = ""] = Object.keys(await formed());
    const form = name.slice(0, 64);
    expect(await networks()).toContain(form);
    expect(await round()).toMatchObject({ form, form_bytes: FORM.length });
    expect((await round()).form_at).not.toBeNull();
    // Where one lies, none is ordered.
    await idle();
    night(1);
    await idle();
  });

  it("is tried once a night, named after three and given up after fourteen", async () => {
    await ready();
    await passed();
    for (let n = 0; n < 14; n++) {
      night(n);
      expect(await round()).toMatchObject({ state: "passed", form_nights: n });
      expect((await learned()).exceptions).toEqual(
        n < 3
          ? [NO_PUCK]
          : [{ what: "form", part: "numbers", nights: n }, NO_PUCK],
      );
      // One that says no and one that breaks count the same.
      await turn(n % 2 ? { state: "failed" } : null);
      await idle();
    }
    night(14);
    await idle();
    expect(await round()).toMatchObject({ state: "failed", word: "form" });
    // Its files go with the next look.
    await idle();
    expect(await networks()).not.toContain(await sha(CANDIDATE));
    expect(await networks()).toContain(LIVE);
  }, 60_000);

  it("is dropped when the turn that brought it did not pass", async () => {
    await ready();
    await passed();
    const before = await networks();
    await turn({ state: "failed" }, await formed());
    expect(await round()).toMatchObject({ state: "passed", form_at: null });
    expect(await networks()).toEqual(before);
    night(1);
    // A file by any other name is no form.
    await turn({ state: "passed" }, { "numbers.coreml": FORM });
    expect(await round()).toMatchObject({ state: "passed", form: null });
    expect(await networks()).toEqual(before);
  });

  it("goes on after a restart in the middle of its turn", async () => {
    await ready();
    await passed();
    const program = new Teacher();
    const courier = await taken(program);
    await courier.begin();
    await courier.until(() => !!program.turn);
    await courier.restart();
    await program.says({ state: "passed" }, await formed());
    const [name] = Object.keys(await formed());
    courier.cutAt = `/made/${name}`;
    await courier.until(free);
    expect((await round()).form_at).not.toBeNull();
    expect(await round()).toMatchObject({ form_nights: 1 });
  });
});

import { describe, expect, test } from "vitest";
import {
  available,
  type byCut,
  life,
  onOffer,
  searched,
  wishes,
} from "./stock";

const ring = (id: string, more: Record<string, unknown> = {}) =>
  ({
    id,
    label: id,
    kind: id.startsWith("fire") ? "FIRE" : "Radius",
    enabled: 1,
    reserved: 0,
    cycles_used: 0,
    cycle_capacity: 320,
    guide: { position: 0 },
    ...more,
  }) as unknown as Parameters<typeof byCut>[0];
const settings = { cyclesPerBlade: 4, lowRingPercent: 20 };
const ask = (name: string, hollow: string, at: number, note = "") => ({
  user_id: name,
  name,
  hollow_id: hollow,
  note,
  created_at: at,
});

describe("ring life", () => {
  test("a reservation is set aside and never counted as usage", () => {
    const booked = life(ring("a", { cycles_used: 200, reserved: 2 }), settings);
    expect(booked).toMatchObject({ left: 120, full: 320, pairs: 15, held: 16 });
    expect(booked.status).toBeUndefined();
  });
  test("what is set aside never passes what is left", () => {
    expect(
      life(ring("a", { cycles_used: 316, reserved: 3 }), settings),
    ).toMatchObject({ left: 4, pairs: 0, held: 4 });
  });
  test("only a low or an empty ring has a status", () => {
    expect(life(ring("a", { cycles_used: 300 }), settings).status).toBe("low");
    expect(life(ring("a", { cycles_used: 320 }), settings).status).toBe(
      "empty",
    );
  });
});

test("rings on offer: what needs a person first, then bite to glide", () => {
  const rings = [
    ring("fire", { guide: { position: 1 } }),
    ring("b", { guide: { position: 5 } }),
    ring("off", { enabled: 0 }),
    ring("low", { cycles_used: 300, guide: { position: 9 } }),
    ring("a", { guide: { position: 2 } }),
  ];
  expect(onOffer(rings, settings).map((one) => one.id)).toEqual([
    "low",
    "a",
    "b",
    "fire",
  ]);
});

describe("requests", () => {
  const rings = [
    ring("on"),
    ring("off", { enabled: 0 }),
    ring("two", { enabled: 0 }),
  ];
  const requests = [
    ask("Sam", "off", 2),
    ask("Moe", "on", 1),
    ask("Lu", "two", 5),
    ask("Kit", "two", 4),
  ];
  test("hollows nobody can book come first, the most asked for before them all", () => {
    const list = wishes(rings, requests);
    expect(list.map((wish) => wish.ring.id)).toEqual(["two", "off", "on"]);
    expect(list[0]?.requests.map((one) => one.name)).toEqual(["Kit", "Lu"]);
  });
  test("search reads the name, the hollow, the note and what is on offer", () => {
    const one = ask("Moe", "on", 1, "For outdoor ice");
    expect(searched(one, rings[0], " MOE ")).toBe(true);
    expect(searched(one, rings[0], "outdoor")).toBe(true);
    expect(searched(one, rings[0], "on offer")).toBe(true);
    expect(searched(one, rings[1], "on offer")).toBe(false);
  });
  test("search finds a hollow typed with the mark the pages write", () => {
    const one = ask("Moe", "on", 1);
    const cut = ring("on", { label: '3/8"' });
    for (const typed of ['3/8"', "3/8″"])
      expect(searched(one, cut, typed)).toBe(true);
  });
  test("an empty ring cannot be booked", () => {
    expect(available(ring("a", { cycles_used: 320 }))).toBe(false);
    expect(available(undefined)).toBe(false);
  });
});

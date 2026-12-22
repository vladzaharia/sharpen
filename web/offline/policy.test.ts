import { describe, expect, it, vi } from "vitest";
import {
  type Keep,
  pick,
  untilOthersInGame,
  untilOwn,
  untilSession,
  withoutIds,
} from "./policy";
import { read } from "./read";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
});

type Answer = { name: string; phone?: string };
const base = {
  queryKey: ["answer"] as const,
  queryFn: async (): Promise<Answer> => ({ name: "Kim" }),
};
const keep: Keep<Answer, { name: string }> = {
  of: "person",
  teams: () => [],
  names: false,
  version: 1,
  fields: ({ name }) => ({ name }),
  restore: (kept) => kept,
  until: (_, confirmed) => untilOwn(confirmed),
};

describe("a read's answer to how it is kept", () => {
  it("is part of every read", () => {
    // @ts-expect-error a read that does not say how it is kept does not compile
    read(base);
    // @ts-expect-error a team's answer says which team it was for
    read({ ...base, keep: { ...keep, of: "team" } });
    const { names: _, ...unnamed } = keep;
    // @ts-expect-error it says whether it names other people
    read({ ...base, keep: unnamed });
    expect(read({ ...base, keep }).persister).toBeTypeOf("function");
    expect(read({ ...base, keep: "never" }).persister).toBeUndefined();
  });

  it("ends the reader's own data, others' and a session's at their own time", () => {
    const day = 86_400_000;
    expect(untilOwn(0)).toBe(14 * day);
    expect(untilOwn(0, "rally")).toBe(7 * day);
    expect(untilOthersInGame(1000)).toBe(1_000_000 + day);
    expect(untilSession(1000)).toBe(1_000_000 + day / 2);
  });

  it("takes only named fields, and no id out of a text", () => {
    expect(pick({ a: 1, b: undefined, c: 3 }, ["a", "b"])).toEqual({ a: 1 });
    expect(withoutIds("Ask <@100000000000000041> at 6")).toBe("Ask  at 6");
    expect(withoutIds("100000000000000041")).toBe("");
  });
});

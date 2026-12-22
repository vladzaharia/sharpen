import { describe, expect, it, vi } from "vitest";
import { ADAPTERS, type AdapterId } from "../src/stick-puck/adapters/index";
import { cleanTitle, TITLE_MAX } from "../src/stick-puck/adapters/title";
import { rinkSource, SEATTLE } from "../src/stick-puck/packs/index";
import { SESSION_KINDS } from "../src/stick-puck/types";
import type { Fixture } from "./support/rink-contract";

const FIXTURES = import.meta.glob<Fixture>(
  "./fixtures/stick-puck/*/contract.ts",
  {
    eager: true,
    query: "",
    import: "default",
  },
);

/** Long runs inside a title or a time range: a pattern that starts over at each character needs billions of steps. */
const RUNS = [
  " ".repeat(100_000),
  "(LR ".repeat(25_000),
  "stick ".repeat(20_000),
];

it("cuts a title and then collapses its spaces", () => {
  expect(cleanTitle("  Adult \n  Hockey  ")).toBe("Adult Hockey");
  expect(cleanTitle("a".repeat(TITLE_MAX + 50))).toHaveLength(TITLE_MAX);
});

describe.each(Object.entries(FIXTURES))("%s", (path, fixture) => {
  it("reads a long title in time in proportion to it", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const id = path.split("/").at(-2) as AdapterId;
    const pack = fixture.pack ?? SEATTLE;
    const rinks = pack.rinks.filter((r) =>
      SESSION_KINDS.some((k) => rinkSource(r, k)?.adapter === id),
    );
    for (const run of RUNS) {
      let left = 4;
      const body = fixture
        .body()
        .replace(/hockey|puck|"time_range":\s*"/gi, (word) =>
          left-- > 0 ? `${word}${run}x` : word,
        );
      expect(left).toBeLessThan(4);
      try {
        ADAPTERS[id].parse(rinks as never, body, pack, [...SESSION_KINDS]);
      } catch {
        // A payload that is not what it should be may be refused.
      }
    }
  });
});

it("reads a booking page's token in time in proportion to the page", () => {
  const read = ADAPTERS.perfectmind.handshake?.read;
  expect(read).toBeDefined();
  expect(() => read?.({ body: "<input ".repeat(70_000) } as never)).toThrow(
    "no token",
  );
});

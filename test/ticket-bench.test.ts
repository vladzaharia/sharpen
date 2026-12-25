import { describe, expect, it } from "vitest";
import { editGame } from "../src/team/games";
import { SETTLE_MS } from "../src/team/ticket/times";
import type { Bench, Out } from "./scenes/bench";
import { stored } from "./scenes/bench";
import { club, game } from "./scenes/club";
import { outbound } from "./setup";
import { brokenMode } from "./team-stub";

/** The picture a message shows, if the bench was given a file for it. */
const picture = ({ message, files }: Out) => {
  const gallery = message?.components?.find((part) => part.type === 12);
  const url = gallery?.type === 12 ? gallery.items[0]?.media.url : undefined;
  return url?.startsWith("attachment://")
    ? files[url.slice("attachment://".length)]
    : undefined;
};

const settle = async (bench: Bench) => {
  const { vi } = await import("vitest");
  vi.setSystemTime(Date.now() + SETTLE_MS);
  await bench.alarm();
};

const posted = club("2026-12-10T09:00", game(), async (bench) => {
  await bench.alarm();
  bench.at("2026-12-10T18:10");
});

describe.skipIf(brokenMode)("the bench's pictures", () => {
  it("stand after a press and after the settling edit", async () => {
    await stored(posted, async (bench) => {
      await bench.press("In", "Moreau");
      const pressed = bench.out.at(-1) as Out;
      expect(picture(pressed)).toBeDefined();
      await settle(bench);
      const settled = bench.out.at(-1) as Out;
      expect(settled).not.toBe(pressed);
      expect(picture(settled)).toBeDefined();
    }).build();
  });

  it("stand after the game moves", async () => {
    await stored(posted, async (bench) => {
      await bench.press("In", "Moreau");
      await settle(bench);
      await bench.inServer(({ storage }, sql) =>
        storage.transactionSync(() => {
          editGame(
            sql,
            {
              actorId: "captain",
              access: { manager: true },
              rank: () => "captain",
            },
            Math.floor(Date.now() / 1000),
            "northshore",
            { rink: "Rink 1" },
          );
        }),
      );
      const before = bench.out.length;
      await settle(bench);
      // The card is edited, and one line under it says that the game moved.
      expect(bench.out.slice(before).some(picture)).toBe(true);
    }).build();
  });

  it("are lost when the settling edit sends no file", async () => {
    await stored(posted, async (bench) => {
      await bench.press("In", "Moreau");
      const real = outbound.getMockImplementation() as typeof fetch;
      outbound.mockImplementation((input, init) =>
        real(
          input,
          init?.body instanceof FormData
            ? { ...init, body: init.body.get("payload_json") as string }
            : init,
        ),
      );
      await settle(bench);
      expect(picture(bench.out.at(-1) as Out)).toBeUndefined();
    }).build();
  });
});

describe.skipIf(brokenMode)("More", () => {
  it("links the rink guide of a rink that has one", async () => {
    const at = club(
      "2026-12-10T09:00",
      game({ rink: "Kirkland Rink 2" }),
      async (bench) => {
        await bench.alarm();
        bench.at("2026-12-10T18:10");
      },
    );
    await stored(at, async (bench) => {
      await bench.press("More", "Moreau");
      expect(JSON.stringify(bench.out.at(-1)?.message)).toMatch(
        /"style":5,"label":"Rink guide","url":"[^"]+tab=rink/,
      );
    }).build();
  });
});

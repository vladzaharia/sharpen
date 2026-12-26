/** Tonight's ticket and what is said around it: the cases a review found. */
import { describe, expect, it, vi } from "vitest";
import { queueTestDm } from "../src/team/dm-messages";
import { guildId } from "./helpers";
import { type Bench, stored } from "./scenes/bench";
import { answers, club, game, PEOPLE } from "./scenes/club";
import { brokenMode } from "./team-stub";

/** No hole, and the lines out: the ticket has Running late. */
const lines = (bench: Bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO team_game_settings (team_id, min_dressed, goalies) VALUES ('ice-owls', 0, 0)",
    );
    sql.exec(
      "INSERT INTO rosters (game_id, state, published_at, published_slots, published_revision, updated_at) VALUES ('northshore', 'published', ?, '[]', 0, 0)",
      Math.floor(Date.now() / 1000),
    );
  });

/** Thursday's game, on the evening of the game, its second ticket up. */
const tonight = club(
  "2026-12-17T09:00",
  game(),
  answers({ Moreau: "in" }),
  lines,
  async (bench) => {
    await bench.alarm();
    bench.at("2026-12-17T18:10");
    await bench.alarm();
  },
);

const nonces = (bench: Bench, reader: string, words: string) =>
  bench.out
    .filter((out) => out.reader === reader && !out.private)
    .filter((out) => JSON.stringify(out.message).includes(words))
    .map((out) => (out.message as { nonce?: string } | undefined)?.nonce)
    .filter(Boolean);
const later = async (bench: Bench, seconds = 90) => {
  vi.setSystemTime(Date.now() + seconds * 1000);
  await bench.alarm();
};

describe.skipIf(brokenMode)("a message said twice", () => {
  it("reaches the Captain both times: late, then on time after all", async () => {
    await stored(tonight, async (bench) => {
      await bench.press("tm:game:northshore:late", "Moreau");
      await bench.submit({ minutes: "20" }, "Moreau");
      await later(bench);
      await bench.press("tm:game:northshore:ontime", "Moreau");
      await later(bench);
      const sent = nonces(bench, "Hollander", "Moreau is ");
      expect(sent).toHaveLength(2);
      expect(new Set(sent).size).toBe(2);
    }).build();
  });

  it("is a new message for a second test DM", async () => {
    await stored(tonight, async (bench) => {
      for (let n = 0; n < 2; n++) {
        await bench.inServer(({ storage }) =>
          queueTestDm(storage, PEOPLE.Moreau.id, guildId),
        );
        await later(bench);
      }
      const sent = nonces(bench, "Moreau", "Messages from your teams");
      expect(sent).toHaveLength(2);
      expect(new Set(sent).size).toBe(2);
    }).build();
  });
});

describe.skipIf(brokenMode)("In, and late into a full game", () => {
  it("says the place on the waitlist, and tells no Captain", async () => {
    await stored(tonight, async (bench) => {
      await bench.inServer((_, sql) =>
        sql.exec("UPDATE team_game_settings SET max_skaters = 1"),
      );
      await bench.press("tm:game:northshore:late", "Germaine");
      await bench.press("tm:game:northshore:inlate", "Germaine");
      await bench.submit({ minutes: "20" }, "Germaine");
      expect(JSON.stringify(bench.out.at(-1)?.message)).toMatch(/waitlist/i);
      await later(bench);
      expect(
        nonces(bench, "Hollander", "Germaine is running late"),
      ).toHaveLength(0);
    }).build();
  });
});

const second = (bench: Bench) =>
  JSON.stringify(
    bench.out.findLast(
      (out) =>
        !out.reader &&
        JSON.stringify(out.message).includes("tm:game:northshore:"),
    )?.message,
  );
const posted = async (bench: Bench, local: string) => {
  bench.at(local);
  await bench.alarm();
};

describe.skipIf(brokenMode)("the day's word", () => {
  it("is Today on the morning of a game posted the evening before", async () => {
    await stored(
      club("2026-12-16T09:00", game({ at: "2026-12-17T12:00" }), lines),
      async (bench) => {
        await bench.alarm();
        await posted(bench, "2026-12-16T18:10");
        expect(second(bench)).toContain("Tomorrow");
        await posted(bench, "2026-12-17T00:05");
        expect(second(bench)).toContain("Today");
        expect(second(bench)).not.toContain("Tomorrow");
      },
    ).build();
  });

  it("is Tonight all evening before a 12:15 AM game", async () => {
    await stored(
      club("2026-12-17T09:00", game({ at: "2026-12-18T00:15" }), lines),
      async (bench) => {
        await bench.alarm();
        await posted(bench, "2026-12-17T18:10");
        expect(second(bench)).toContain("Tonight");
        await posted(bench, "2026-12-18T00:05");
        expect(second(bench)).toContain("Tonight");
      },
    ).build();
  });
});

describe.skipIf(brokenMode)(
  "the buttons of a ticket with the lines out",
  () => {
    const limited = (bench: Bench) =>
      bench.inServer((_, sql) =>
        sql.exec("UPDATE team_game_settings SET max_skaters = 3"),
      );

    it("take a player in while spots are open", async () => {
      await stored(tonight, async (bench) => {
        await limited(bench);
        await bench.press("tm:game:northshore:out", "Germaine");
        await later(bench);
        expect(second(bench)).toContain("2 spots open");
        expect(second(bench)).toContain("tm:game:northshore:in");
        expect(second(bench)).toContain("tm:game:northshore:late");
      }).build();
    });

    it("offer no Running late before it is taken", async () => {
      await stored(
        club("2026-12-16T09:00", game({ at: "2026-12-17T12:00" }), lines),
        async (bench) => {
          await bench.alarm();
          await posted(bench, "2026-12-16T18:10");
          expect(second(bench)).toContain("tm:game:northshore:out");
          expect(second(bench)).not.toContain("tm:game:northshore:late");
          await posted(bench, "2026-12-17T10:05");
          expect(second(bench)).toContain("tm:game:northshore:late");
        },
      ).build();
    });
  },
);

describe.skipIf(brokenMode)("I'm here", () => {
  const offered = async (bench: Bench, sql: string) => {
    await bench.at("2026-12-17T21:35");
    await bench.press("tm:game:northshore:out", "Germaine");
    await bench.inServer((_, db) => db.exec(sql));
    await bench.press("tm:game:northshore:here", "Germaine");
    return JSON.stringify(bench.out.at(-1)?.message);
  };

  for (const [when, change, said] of [
    ["the final", "UPDATE games SET status = 'final'", "played"],
    ["a cancellation", "UPDATE games SET status = 'cancelled'", "cancelled"],
    [
      "he left the team",
      "UPDATE team_roles SET role_id = 'gone' WHERE team_id = 'ice-owls'",
      "not on",
    ],
  ] as const)
    it(`tells nobody after ${when}`, async () => {
      await stored(tonight, async (bench) => {
        const reply = await offered(bench, change);
        expect(reply).toContain(said);
        expect(reply).not.toContain("told");
      }).build();
    });

  it("is not offered once a practice is over", async () => {
    await stored(
      club(
        "2026-12-17T09:00",
        game({ at: "2026-12-17T18:00", kind: "practice" }),
      ),
      async (bench) => {
        await bench.alarm();
        await bench.at("2026-12-17T23:30");
        await bench.press("tm:game:northshore:out", "Germaine");
        expect(JSON.stringify(bench.out.at(-1)?.message)).not.toContain(
          "tm:game:northshore:here",
        );
      },
    ).build();
  });
});

describe.skipIf(brokenMode)("More after puck drop", () => {
  it("holds what can still be done", async () => {
    await stored(tonight, async (bench) => {
      const more = async (who: "Germaine" | "Hollander") => {
        await bench.press("tm:game:northshore:more", who);
        return JSON.stringify(bench.out.at(-1)?.message);
      };
      await bench.at("2026-12-17T21:35");
      await bench.alarm();
      const player = await more("Germaine");
      expect(player).not.toContain("not saved");
      expect(player).toContain("tm:game:northshore:here");
      expect(player).not.toContain("tm:game:northshore:in");
      expect(player).not.toContain("tm:game:northshore:note");
      expect(await more("Hollander")).toContain("tm:game:northshore:manage");
    }).build();
  });
});

describe.skipIf(brokenMode)(
  "the week's line while the ticket goes up again",
  () => {
    it("stays as it was, whatever changes meanwhile", async () => {
      await stored(
        club("2026-12-14T09:00", game(), answers({ Moreau: "in" })),
        async (bench) => {
          await bench.alarm();
          await posted(bench, "2026-12-17T18:10");
          const week = () =>
            bench.inServer((_, sql) =>
              sql
                .exec<{ active: number; published_phase: string }>(
                  "SELECT active, published_phase FROM posts WHERE kind = 'game-week'",
                )
                .one(),
            );
          const before = await week();
          expect(before.published_phase).toMatch(/^short:/);
          await bench.inServer((_, sql) => {
            sql.exec(
              "UPDATE posts SET message_id = NULL, attempts = 1, next_attempt = ? WHERE kind = 'game-card' AND subject = 'northshore'",
              Date.now() + 600_000,
            );
            sql.exec(
              "UPDATE posts SET revision = revision + 1, next_attempt = 0 WHERE kind = 'game-week'",
            );
          });
          await later(bench);
          expect(await week()).toEqual(before);
        },
      ).build();
    });
  },
);

describe.skipIf(brokenMode)("late without a number of minutes", () => {
  it("can be taken back", async () => {
    await stored(tonight, async (bench) => {
      await bench.inServer((_, sql) =>
        sql.exec(
          "UPDATE availability SET timing = 'late' WHERE person_id = 'Moreau'",
        ),
      );
      await bench.press("tm:game:northshore:late");
      expect(JSON.stringify(bench.out.at(-1)?.form)).toContain('"value":"0"');
    }).build();
  });
});

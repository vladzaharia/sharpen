import { afterEach, describe, expect, it, vi } from "vitest";
import { shirtColors } from "../src/team/coaching/replay-print";
import { prunePicks } from "../src/team/nudges";
import { refreshRoom } from "../src/team/rink/room";
import { inClubColor } from "../src/team/sweater-discord";
import { guildId } from "./helpers";
import { Bench } from "./scenes/bench";
import { answers, club, game, PEOPLE, TEAM } from "./scenes/club";
import { expectLogs, outbound } from "./setup";

let bench: Bench;
afterEach(() => {
  for (const undo of bench.undo) undo();
  vi.useRealTimers();
});

const ID = `tm:dm:${guildId}:gd:northshore`;
/** Light blue, as the store counts it: the club's home color, and the darker of its two. */
const BLUE = 14;
const WHITE = 1;
const NUMBER = Number(PEOPLE.Moreau.number);

/** Moreau's ticket for a scrimmage, sent to him ninety minutes before it. */
async function sent(jersey: "light" | "" = "light", kind = "scrimmage") {
  bench = new Bench();
  await bench.hold();
  await club("2026-12-17T12:00", game({ kind, jersey: "light" }))(bench);
  await bench.inServer((_, sql) => {
    if (!jersey) sql.exec("UPDATE games SET jersey=NULL");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
      TEAM,
    );
  });
  await answers({ Moreau: "in" })(bench);
  await bench.alarm();
  bench.at("2026-12-17T20:05");
  await bench.alarm();
}

const ticket = () => {
  // An edit is a new entry under the same id, so the newest is what he sees.
  const found = bench.out.findLast((out) =>
    JSON.stringify(out.message ?? "").includes(`${ID}:`),
  );
  if (!found) throw new Error("No ticket was sent");
  return found;
};
type Part = { type: number; content?: string; components?: Part[] } & {
  custom_id?: string;
  label?: string;
  style?: number;
};
const flat = (parts: Part[] = []): Part[] =>
  parts.flatMap((part) => [part, ...flat(part.components)]);
const parts = () => flat(ticket().message?.components as unknown as Part[]);
const words = () =>
  parts()
    .map((part) => part.content ?? "")
    .join("\n");
const rows = () =>
  parts()
    .filter((part) => part.type === 1)
    .map((row) => (row.components ?? []).map((button) => button.label));
const press = (action: string) => bench.press(`${ID}:${action}`);
const form = () => bench.out.at(-1)?.form;
/** The private reply a refused press gets. */
const refusal = () => JSON.stringify(bench.out.at(-1)?.message ?? "");
const stored = () =>
  bench.inServer((_, sql) =>
    sql.exec("SELECT answer,number,color FROM hone_sweaters").toArray(),
  );
const ASKED =
  "**Which sweater tonight?**\n-# Teammates see your name on the film.";

describe("the question on a scrimmage ticket", () => {
  it("stands under the ticket's own row", async () => {
    await sent();
    expect(words()).toContain(ASKED);
    expect(rows()).toEqual([
      ["I’m late", "Can’t make it"],
      [`White ${NUMBER}`, "In goal", "Another", "Skip"],
    ]);
  });

  it("offers two answers and a form to somebody without a known sweater", async () => {
    await sent("");
    expect(rows()[1]).toEqual(["In goal", "Choose sweater", "Skip"]);
  });

  it("is not asked before a league game", async () => {
    await sent("light", "game");
    expect(words()).not.toContain("Which sweater");
    expect(rows()).toHaveLength(1);
  });

  it("saves a sweater and puts its line where the jersey line stood", async () => {
    await sent();
    await press("sweater");
    expect(await stored()).toEqual([
      { answer: "worn", number: NUMBER, color: WHITE },
    ]);
    expect(words()).not.toContain("Which sweater");
    expect(words()).not.toContain("Light jersey");
    expect(words().match(/tonight/g)).toHaveLength(1);
    expect(words()).toContain(`White ${NUMBER} tonight`);
    // Redrawn where it stood, the picture with it.
    expect(parts()[0]?.type).toBe(12);
    expect(Object.keys(ticket().files)).toEqual(["ticket.png"]);
    expect(rows()).toEqual([["I’m late", "Can’t make it", "Change sweater"]]);
  });

  it("changes nothing when the same press is delivered twice", async () => {
    await sent();
    const before = ticket().message;
    const id = parts().find((part) =>
      part.custom_id?.startsWith(`${ID}:sweater:`),
    )?.custom_id as string;
    const old = { ...ticket(), message: before };
    await bench.pressOn(old, id);
    const first = words();
    await bench.pressOn(old, id);
    expect(words()).toBe(first);
    expect(await stored()).toHaveLength(1);
  });

  it("saves what the pressed button says, also when the number has changed since", async () => {
    await sent();
    await bench.inServer((_, sql) => {
      sql.exec("UPDATE people SET number='88' WHERE id='Moreau'");
    });
    await press("sweater");
    expect(await stored()).toEqual([
      { answer: "worn", number: NUMBER, color: WHITE },
    ]);
  });

  it("saves goal and says so", async () => {
    await sent();
    await press("sweater-goal");
    expect(await stored()).toEqual([
      { answer: "goal", number: null, color: null },
    ]);
    expect(words()).toContain("In goal tonight");
    expect(words()).not.toContain("Light jersey");
  });

  it("leaves no line and no button after Skip", async () => {
    await sent();
    await press("sweater-skip");
    expect(await stored()).toEqual([
      { answer: "skip", number: null, color: null },
    ]);
    expect(words()).not.toContain("Which sweater");
    expect(words()).toContain("Light jersey");
    expect(rows()).toEqual([["I’m late", "Can’t make it"]]);
  });

  it("brings the question back for Change, and Keep it changes nothing", async () => {
    await sent();
    await press("sweater-goal");
    await press("sweater-change");
    expect(words()).toContain(ASKED);
    expect(words()).not.toContain("In goal tonight");
    expect(rows()).toEqual([
      ["I’m late", "Can’t make it"],
      [`White ${NUMBER}`, "In goal", "Another", "Keep it"],
    ]);
    await press("sweater-keep");
    expect(words()).toContain("In goal tonight");
    expect(await stored()).toEqual([
      { answer: "goal", number: null, color: null },
    ]);
  });

  const picture = () =>
    (
      parts().find((part) => part.type === 12) as
        | { items?: { description?: string }[] }
        | undefined
    )?.items?.[0]?.description;

  it("draws a borrowed sweater in the edit that follows the press", async () => {
    await sent();
    expect(picture()).toContain(`light sweater ${NUMBER}`);
    await press("sweater-other");
    await bench.submit({ number: "31", color: String(BLUE) });
    // The answer to a press carries no file, and the old picture would say another number.
    expect(words()).toContain("Light blue 31 tonight");
    expect(picture()).toBeUndefined();
    bench.at("2026-12-17T20:06");
    await bench.alarm();
    expect(picture()).toContain("light blue sweater 31");
    expect(Object.keys(ticket().files)).toContain("ticket.png");
    expect(words()).toContain("Light blue 31 tonight");
    // Asked to change it, the picture still wears the last word.
    await press("sweater-change");
    expect(picture()).toContain("light blue sweater 31");
    // In goal is no sweater of its own: back to his number, by another edit.
    await press("sweater-goal");
    expect(picture()).toBeUndefined();
    bench.at("2026-12-17T20:07");
    await bench.alarm();
    expect(picture()).toContain(`light sweater ${NUMBER}`);
  });

  it("wears the club's own color only where neither other sweater does", () => {
    const club = (primary: string, secondary: string) => ({
      name: "Ice Owls",
      short: "IO",
      primary,
      secondary,
    });
    const wears = (us: ReturnType<typeof club>, color: string) =>
      inClubColor(us, shirtColors.indexOf(color as never));
    const owls = club("#7fd6f7", "#0d2744");
    expect(wears(owls, "Light blue")).toBe(true);
    expect(wears(owls, "Navy")).toBe(false);
    expect(wears(owls, "White")).toBe(false);
    expect(wears(club("#0d2744", "#f1f6f8"), "Navy")).toBe(false);
    expect(wears(club("#c8102e", "#000000"), "Red")).toBe(true);
    expect(wears(club("#f1f6f8", "#12304f"), "White")).toBe(false);
  });

  it.each(["sweater", "sweater-goal", "sweater-skip"])(
    "keeps the picture where %s leaves his number on it",
    async (action) => {
      await sent();
      const before = picture();
      await press(action);
      expect(picture()).toBe(before);
    },
  );

  it("opens a form with tonight's color chosen already", async () => {
    await sent();
    await press("sweater-other");
    expect(form()?.title).toBe("Sweater tonight");
    expect(JSON.stringify(form())).toContain(
      `{"label":"White","value":"${WHITE}","default":true},{"label":"Light blue","value":"${BLUE}"}`,
    );
    await bench.submit({ number: "7" });
    expect(await stored()).toEqual([
      { answer: "worn", number: 7, color: WHITE },
    ]);
    expect(words()).toContain("White 7 tonight");
  });

  it.each(["", "100", "1.5", "-1", "#7"])(
    "refuses %j as a number",
    async (number) => {
      await sent();
      await press("sweater-other");
      await bench.submit({ number });
      expect(refusal()).toContain("**Pick a number from 0 to 99**");
      expect(await stored()).toEqual([]);
    },
  );

  it("refuses a color that is not the team's", async () => {
    await sent();
    await press("sweater-other");
    await bench.submit({ number: "7", color: "5" });
    expect(refusal()).toContain("**Pick one of your team’s colors**");
    expect(await stored()).toEqual([]);
  });

  it("refuses every answer once the game has started", async () => {
    await sent();
    await press("sweater-other");
    bench.at("2026-12-17T21:31");
    await bench.submit({ number: "7" });
    expect(refusal()).toContain("**The game has started**");
    for (const action of ["sweater", "sweater-goal", "sweater-skip"]) {
      await press(action);
      expect(refusal()).toContain("**The game has started**");
    }
    await press("sweater-other");
    expect(refusal()).toContain("**The game has started**");
    expect(await stored()).toEqual([]);
  });

  it("is gone for somebody who has dropped", async () => {
    await sent();
    const old = { ...ticket(), message: ticket().message };
    await bench.inServer((_, sql) => {
      sql.exec("UPDATE availability SET status='out'");
    });
    await bench.pressOn(old, `${ID}:sweater-goal`);
    expect(refusal()).toContain("**You aren’t In for this game**");
    await bench.pressOn(old, `${ID}:sweater-keep`);
    expect(refusal()).toContain("**You aren’t In for this game**");
    expect(await stored()).toEqual([]);
  });

  it("says a game is cancelled, not that he is out", async () => {
    await sent();
    const old = { ...ticket(), message: ticket().message };
    await bench.inServer((_, sql) => {
      sql.exec("UPDATE games SET status='cancelled'");
    });
    for (const action of ["sweater-goal", "sweater-keep"]) {
      await bench.pressOn(old, `${ID}:${action}`);
      expect(refusal()).toContain("is cancelled. Nobody needs your answer");
    }
    expect(await stored()).toEqual([]);
  });

  it("draws the ticket without the question once Hone+ is off", async () => {
    await sent();
    await bench.inServer((_, sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=0");
    });
    await press("sweater-goal");
    expect(words()).not.toContain("Which sweater");
    expect(words()).toContain("Light jersey");
    expect(rows()).toEqual([["I’m late", "Can’t make it"]]);
    expect(await stored()).toEqual([]);
  });

  it("says Out in the picture once he is out, also after the start", async () => {
    await sent();
    expect(picture()).toContain("You are in");
    await press("out");
    expect(picture() ?? "").not.toContain("You are in");
    for (const at of ["2026-12-17T20:06", "2026-12-17T21:31"]) {
      bench.at(at);
      await bench.alarm();
      expect(picture()).toContain("You are out");
    }
  });

  /** Navy and silver, which film has no name for: nobody can say which of them is the light one's code. */
  const silver = () =>
    bench.inServer((_, sql) => {
      sql.exec(
        "UPDATE teams SET jerseys=?",
        JSON.stringify({
          jerseyColors: {
            home: { primary: "#0d2744", secondary: "#ffffff" },
            away: { primary: "#c0c0c0", secondary: "#000000" },
          },
          loginJersey: "app",
        }),
      );
    });

  it("offers no number in the other sweater where tonight's color is unknown", async () => {
    await sent();
    await silver();
    await press("sweater-goal");
    await press("sweater-change");
    expect(rows()[1]?.join()).not.toContain(`Navy ${NUMBER}`);
    expect(rows()[1]?.join()).not.toContain(`Gray ${NUMBER}`);
    await press("sweater-other");
    // Both sweaters can be named, the silver one by the nearest color film has.
    expect(JSON.stringify(form())).toContain(
      '{"label":"Gray","value":"3"},{"label":"Navy","value":"10"}',
    );
    await bench.submit({ number: "31", color: "10" });
    bench.at("2026-12-17T20:06");
    await bench.alarm();
    expect(picture()).toContain("dark sweater 31");
  });

  it("keeps the question open through the edit still waiting", async () => {
    await sent();
    await press("sweater-other");
    await bench.submit({ number: "31", color: String(BLUE) });
    await press("sweater-change");
    bench.at("2026-12-17T20:06");
    await bench.alarm();
    expect(picture()).toContain("light blue sweater 31");
    expect(words()).toContain(ASKED);
    await press("sweater-keep");
    expect(words()).not.toContain(ASKED);
  });

  it("forgets that the question stood open once the game is over", async () => {
    await sent();
    await press("sweater-goal");
    await press("sweater-change");
    const open = () =>
      bench.inServer(
        ({ storage }) =>
          [...storage.kv.list({ prefix: "sweater-asking:" })].length,
      );
    expect(await open()).toBe(1);
    bench.at("2026-12-18T01:00");
    await bench.inServer((core) =>
      prunePicks(core, Math.floor(Date.now() / 1000)),
    );
    expect(await open()).toBe(0);
  });

  /** Runs `during` while the first edit is on its way to Discord. */
  const whileEditing = (during: () => Promise<unknown>) => {
    const discord = outbound.getMockImplementation();
    let done = false;
    outbound.mockImplementation(async (input, init) => {
      if (
        !done &&
        init?.method === "PATCH" &&
        String(input).endsWith(`/messages/${ticket().id}`)
      ) {
        done = true;
        await during();
      }
      return (discord as typeof fetch)(input, init);
    });
  };

  it("sends the edit of a press that arrives while another is on its way", async () => {
    await sent();
    await press("out");
    whileEditing(() => press("in"));
    for (const at of ["2026-12-17T20:06", "2026-12-17T20:07"]) {
      bench.at(at);
      await bench.alarm();
    }
    expect(picture()).toContain("You are in");
  });

  it("does not tell him a new room again where the edit failed", async () => {
    expectLogs("discord_delivery_retry");
    await sent();
    const room = (label: string) =>
      bench.inServer((_, sql) => {
        sql.exec(
          "UPDATE games SET locker_room=?, locker_by='person' WHERE id='northshore'",
          label,
        );
        refreshRoom(sql, "northshore");
      });
    await room("3");
    bench.at("2026-12-17T20:06");
    await bench.alarm();
    const discord = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (input, init) =>
      init?.method === "PATCH"
        ? new Response("", { status: 500 })
        : discord(input, init),
    );
    const news = () =>
      bench.out.filter((out) =>
        JSON.stringify(out.message ?? "").includes("room 5 now, not"),
      ).length;
    await room("5");
    bench.at("2026-12-17T20:07");
    await bench.alarm();
    const told = news();
    await press("sweater-other");
    await bench.submit({ number: "31", color: String(BLUE) });
    bench.at("2026-12-17T20:08");
    await bench.alarm();
    expect(told).toBeGreaterThan(0);
    expect(news()).toBe(told);
  });

  describe("the ticket's own presses", () => {
    /** The picture goes with the message: kept by its address, or left out until an edit brings it. */
    const whole = (shown = ticket()) => {
      const sent = JSON.stringify(shown.message);
      expect(
        !sent.includes("attachment://") || "ticket.png" in shown.files,
      ).toBe(true);
    };

    it("keeps the picture through I’m late", async () => {
      await sent();
      await press("late");
      await bench.submit({ minutes: "10" });
      // The bench sends a form without the message it came from, so no picture is there to keep.
      whole();
      bench.at("2026-12-17T20:06");
      await bench.alarm();
      whole();
      expect(parts()[0]?.type).toBe(12);
    });

    it("sends no picture without its file on Can’t make it and In", async () => {
      await sent();
      await press("out");
      whole();
      await press("in");
      whole();
      bench.at("2026-12-17T20:06");
      await bench.alarm();
      whole();
      expect(parts()[0]?.type).toBe(12);
    });

    it("sends no picture without its file from a moved game's message", async () => {
      await sent();
      await bench.pressOn(ticket(), `tm:dm:${guildId}:mv:northshore:in`);
      const moved = bench.out.at(-1);
      expect(JSON.stringify(moved?.message)).toContain("moved to");
      whole(moved);
    });
  });
});

/** What the Captain's list says of who will come, state by state. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Bench } from "./scenes/bench";
import { answers, club, game, type Person, TEAM } from "./scenes/club";

let bench: Bench | undefined;
afterEach(() => {
  for (const undo of bench?.undo ?? []) undo();
  bench = undefined;
  vi.useRealTimers();
});

const IN: Person[] = [
  "Moreau",
  "Germaine",
  "Hollander",
  "Dolo",
  "Dunlop",
  "Mendoza",
  "Jonesy",
  "Goldberg",
  "Shoresy",
  "Hitch",
  "Reed",
];
/** Thursday's question day: Saturday is five days out, Wednesday one. */
const SAT = "2026-12-19T21:30";
const WED = "2026-12-16T13:30";

type Case = {
  at: string;
  in: number;
  minimum: number;
  /** What the model says; left out, it is silent. */
  will?: number;
  subs?: boolean;
  /** So many of the others have said Maybe. */
  maybe?: number;
  /** Everybody else has said Out. */
  rest?: "out";
  /** When the list goes out; left out, Monday's. */
  sent?: string;
};
/** Tuesday's list, a day before the Wednesday game. */
const TUESDAY = "2026-12-15T12:00";

/** The Captain's list of a team with `in` skaters In, two skaters and a goalie on its sub list. */
async function monday(of: Case) {
  const sent = of.sent ?? "2026-12-14T18:00";
  const made = new Bench();
  bench = made;
  await made.hold();
  await club(
    "2026-12-14T17:00",
    game({ at: of.at }),
    answers(Object.fromEntries(IN.slice(0, of.in).map((name) => [name, "in"]))),
  )(made);
  await made.inServer(({ storage }, sql) => {
    for (const [seq, person, position] of [
      [1, "Gaffney", "G"],
      [2, "Braden", "W"],
      [3, "Conway", "W"],
    ] as const) {
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
      if (of.subs !== false || position === "G")
        sql.exec(
          "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, ?, ?, 'Hollander', 0)",
          TEAM,
          person,
          position,
          seq,
        );
    }
    sql.exec(
      "INSERT INTO team_game_settings (team_id, min_dressed) VALUES (?, ?)",
      TEAM,
      of.minimum,
    );
    const silent = sql
      .exec<{ person_id: string }>(
        `SELECT person_id FROM profiles WHERE roles LIKE '%100000000000000301%'
         AND person_id NOT IN (SELECT person_id FROM availability)`,
      )
      .toArray()
      .map((row) => row.person_id);
    const answered =
      of.rest === "out" ? silent : silent.slice(0, of.maybe ?? 0);
    for (const person of answered)
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('northshore', ?, ?, 'card', ?, 99, 99)",
        person,
        of.rest ?? "maybe",
        person,
      );
    if (of.will === undefined) return;
    // Shares that make the sum come out at `will`, and tonight's count already done.
    const many = 1e9;
    const inShare = Math.min(1, of.will / of.in);
    const noneShare = Math.max(0, of.will - of.in) / silent.length;
    const put = (team: string, counts: object) =>
      sql.exec(
        "INSERT INTO who_comes (team_id, format, counted_at, counts, silent) VALUES (?, 1, ?, ?, 0)",
        team,
        Math.floor(Date.now() / 1000),
        JSON.stringify(counts),
      );
    put("", { verdict: { 120: true, 48: true, 24: true } });
    const kinds = {
      in: [many, inShare * many],
      none: [many, noneShare * many],
      out: [many, 0],
    };
    put(TEAM, {
      looks: { 120: { kinds }, 48: { kinds }, 24: { kinds } },
    });
    storage.kv.put("who-comes:night", { date: sent.slice(0, 10), after: null });
  });
  made.at(sent);
  // The players' reminders can go out first: a second turn sends what waits behind them.
  await made.alarm();
  await made.alarm();
  return made;
}

type Part = {
  content?: string;
  label?: string;
  style?: number;
  components?: Part[];
  accessory?: Part;
};
const parts = (list: Part[]): Part[] =>
  list.flatMap((part) => [
    part,
    ...parts(part.components ?? []),
    ...parts(part.accessory ? [part.accessory] : []),
  ]);

/** The Captain's list: its words, and its buttons as label and style. */
function list(made: Bench) {
  // The Captain's list, or the question about one game: its presses say so.
  const out = made.out.findLast((one) =>
    /:list-|list-lines/.test(JSON.stringify(one.message)),
  );
  const all = parts((out?.message?.components ?? []) as Part[]);
  return {
    text: all.flatMap((part) => part.content ?? []).join("\n"),
    labels: all.flatMap((part) => (part.label ? [part.label] : [])),
    filled: all.flatMap((part) =>
      part.style === 1 && part.label ? [part.label] : [],
    ),
  };
}

/** How many yeses the ask takes once its button is pressed. */
async function places(made: Bench, label: string) {
  await made.press(label, "Hollander");
  return made.inServer(
    (_, sql) =>
      sql.exec<{ places: number }>("SELECT places FROM sub_asks").one().places,
  );
}

describe("who will come, to the Captain", () => {
  it("says it where enough are In and fewer will come", async () => {
    const made = await monday({ at: SAT, in: 11, minimum: 11, will: 9 });
    const said = list(made);
    expect(said.text).toContain("About 9 will come Sat");
    expect(said.text).toContain("Braden and Conway are free");
    expect(said.text).not.toContain("short");
    // The answers list has its own button, which stays the filled one.
    expect(said.filled).toEqual(["Do all 3"]);
    expect(await places(made, "Ask both")).toBe(2);
  });

  it("offers to find one where nobody on the list is free", async () => {
    const said = list(
      await monday({ at: SAT, in: 11, minimum: 11, will: 9, subs: false }),
    );
    expect(said.text).toContain("About 9 will come Sat");
    expect(said.text).toContain("Nobody on the list is free");
    expect(said.labels).toContain("Find one");
  });

  it("keeps the answers' shortage within two days and adds the number", async () => {
    const made = await monday({
      at: WED,
      in: 6,
      minimum: 8,
      will: 9,
      sent: TUESDAY,
    });
    const said = list(made);
    expect(said.text).toContain("Wed is 2 short");
    expect(said.text).toContain(
      "About 9 will come. Braden and Conway are free",
    );
    expect(await places(made, "Ask both")).toBe(2);
  });

  it("asks within two days for what is expected to be missing, if that is more", async () => {
    const made = await monday({
      at: WED,
      in: 6,
      minimum: 7,
      will: 4,
      sent: TUESDAY,
    });
    expect(list(made).text).toContain("Wed is 1 short");
    expect(await places(made, "Ask both")).toBe(3);
  });

  it("says nothing further out where the number reaches the minimum", async () => {
    const said = list(await monday({ at: SAT, in: 6, minimum: 8, will: 9 }));
    expect(said.text).not.toContain("short");
    expect(said.text).not.toContain("will come");
    expect(said.text).toContain("have not answered");
    expect(said.labels).not.toContain("Ask both");
  });

  it("says the number further out where it does not reach the minimum", async () => {
    const made = await monday({ at: SAT, in: 6, minimum: 11, will: 9 });
    const said = list(made);
    expect(said.text).toContain("About 9 will come Sat");
    expect(said.text).not.toContain("short");
    expect(await places(made, "Ask both")).toBe(2);
  });

  it("counts the answers further out while the model is silent", async () => {
    const made = await monday({ at: SAT, in: 6, minimum: 10 });
    const said = list(made);
    expect(said.text).toContain("6 are in for Sat");
    expect(said.text).toContain(
      "10 have not answered. Braden and Conway are free",
    );
    expect(said.text).not.toContain("short");
    expect(await places(made, "Ask both")).toBe(4);
  });

  it("does not count a Maybe among those who have not answered", async () => {
    const said = list(await monday({ at: SAT, in: 6, minimum: 10, maybe: 3 }));
    expect(said.text).toContain(
      "7 have not answered. Braden and Conway are free",
    );
  });

  it("stays as it was where those silent can no longer fill it", async () => {
    const said = list(
      await monday({ at: SAT, in: 6, minimum: 10, rest: "out" }),
    );
    expect(said.text).toContain("Sat is 4 short");
    expect(said.text).toContain("Braden and Conway are free");
    expect(said.text).not.toContain("will come");
    expect(said.text).not.toContain("are in for");
  });

  it("stays as it was within two days while the model is silent", async () => {
    const said = list(
      await monday({ at: WED, in: 6, minimum: 10, sent: TUESDAY }),
    );
    expect(said.text).toContain("Wed is 4 short");
    expect(said.text).toContain("Braden and Conway are free");
    expect(said.text).not.toContain("will come");
    expect(said.text).not.toContain("are in for");
    expect(said.filled).not.toContain("Ask both");
  });
});

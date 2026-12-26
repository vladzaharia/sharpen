/** The sharpener at the machine: the night of five reservations and three Walk-ins. */
import { type Bench, stored } from "./bench";
import {
  club,
  PEOPLE,
  type Person,
  sharpener,
  sharpening,
  skates,
} from "./club";
import type { Scene } from "./scene";

type Add = (bench: Bench) => Promise<unknown>;

/** The shop cuts 3/8″ and 1″ too, and the 5/8″ ring has one pair left. */
const rings: Add = (bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "UPDATE hollows SET enabled = 1 WHERE id IN ('radius-3_8', 'radius-7_16', 'radius-1')",
    );
    sql.exec(
      "UPDATE hollows SET cycles_used = cycle_capacity - 14 WHERE id = 'radius-5_8'",
    );
  });
/** Dunlop skates on 1/2″ and reserves 3/8″: the hollow change that goes last. */
const change: Add = async (bench) => {
  await skates("Dunlop", "radius-1_2")(bench);
  await bench.press("sharpen:reserve", "Dunlop");
  await bench.submit({ hollow: "radius-3_8" }, "Dunlop");
  await bench.press("sharpen:confirm-hollow", "Dunlop");
};
const booked = sharpening({
  reserved: {
    Hollander: "radius-1_2",
    Germaine: "radius-5_8",
    Moreau: "radius-1_2",
    Jonesy: "radius-7_16",
  },
});
/** Hans types a session into the form and sends it. */
const make =
  (date: string): Add =>
  async (bench) => {
    bench.at("2026-12-17T12:01");
    await bench.command("sharpen", [], "Hans");
    await bench.submit(
      {
        date,
        time: "7:00 PM",
        description: "Ice Owls vs Wolves",
        slots: "8",
        post_days_before: "2",
      },
      "Hans",
      // View the channel and send messages in it.
      "3072",
    );
  };
const asked: Add = (bench) =>
  bench.inServer((_, sql) => {
    for (const [at, player, note] of [
      [2, "Moreau", "For Sun, Dec 20\nOnly for the tournament"],
      [1, "Dunlop", ""],
    ] as const)
      sql.exec(
        "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES (?, 'radius-5_16', ?, ?)",
        PEOPLE[player].id,
        note,
        at,
      );
  });
/** What a sharpener wrote about Jonesy's pair the last time. */
const lastTime: Add = (bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO reservations (session_id, user_id, slot, hollow_id, completed_at, confirmation_note) VALUES ('last-time', ?, 1, 'radius-7_16', 1, 'nick near the left toe')",
      PEOPLE.Jonesy.id,
    );
  });
const press =
  (to: string, values?: string[]): Add =>
  (bench) =>
    bench.press(to, "Hans", values);
const open: Add = async (bench) => {
  bench.at("2026-12-17T20:01");
  await bench.press("sharpen:view", "Hans");
  await bench.press("sharpen:manage", "Hans");
};
const walkIn =
  (player: Person, hollow: string): Add =>
  async (bench) => {
    await bench.press("sharpen:walkin", "Hans");
    await bench.submit({ player: PEOPLE[player].id, hollow }, "Hans");
  };
const walkIns = [
  skates("Mendoza", "radius-1"),
  skates("Conway", "radius-1_2"),
  skates("Goldberg", "radius-1_2"),
];
const guests = [
  walkIn("Mendoza", "radius-1"),
  walkIn("Conway", "radius-1_2"),
  walkIn("Goldberg", "radius-1_2"),
];
/** One press: the pair that is next, or the ring it needs. */
const next: Add = async (bench) => {
  const own = bench.out.findLast((out) => out.reader === "Hans");
  const shown = JSON.stringify(own?.message);
  await bench.press(
    shown.includes("sharpen:ringon:") ? "sharpen:ringon" : "sharpen:done",
    "Hans",
  );
};
const times = (n: number): Add[] => Array.from({ length: n }, () => next);

/** The season before this night: 80 pairs since September, most of them on 1/2″. */
const season: Add = (bench) =>
  bench.inServer((_, sql) => {
    let at = 0;
    const log = (hollow: string, pairs: number, player?: Person) => {
      for (let i = 0; i < pairs; i++) {
        const id = `season:${at}`;
        const when = Date.parse("2026-09-10T03:00:00Z") + at++ * 86_400_000;
        sql.exec(
          "INSERT INTO usage_log (id, hollow_id, uses, actor_id, created_at, cycles) VALUES (?, ?, 1, ?, ?, 8)",
          id,
          hollow,
          PEOPLE.Hans.id,
          when,
        );
        if (!player) continue;
        sql.exec(
          "INSERT INTO events (kind, session_id, user_id, hollow_id, created_at) VALUES ('completed', ?, ?, ?, ?)",
          id,
          PEOPLE[player].id,
          hollow,
          when,
        );
      }
    };
    log("radius-1_2", 10, "Hollander");
    log("radius-5_8", 8, "Germaine");
    log("radius-1_2", 7, "Goldberg");
    log("radius-1_2", 5, "Moreau");
    log("radius-1_2", 24);
    log("radius-5_8", 12);
    log("radius-3_8", 10);
    log("fire-1_2", 4);
  });

const evening = (...adds: Add[]) =>
  club("2026-12-13T10:00", sharpener, rings, booked, change, ...adds);
/** The night, the acts, and then the sharpener's own message: the session's post changes too. */
const played = (seed: Add, acts: Add[]) =>
  stored(seed, async (bench) => {
    for (const act of acts) await act(bench);
    return bench.out.findLast((out) => out.reader === "Hans");
  });
const scene = (title: string, ...acts: Add[]): Scene => ({
  page: "04",
  title,
  ...played(evening(), acts),
});
/** The same night with the three who walked in. */
const full = (title: string, ...acts: Add[]): Scene => ({
  page: "04",
  title,
  ...played(evening(...walkIns, open, ...guests), acts),
});

/** The rings as drawn: 1/2″ in use, 5/8″ low, FIRE out of use, three pairs booked on 1/2″ and two on 5/8″. */
const stock: Add = (bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "UPDATE hollows SET enabled = 1 WHERE id IN ('radius-7_16', 'radius-1')",
    );
    for (const [id, left] of [
      ["radius-1_2", 198],
      ["radius-5_8", 14],
      ["radius-7_16", 96],
      ["radius-1", 304],
    ] as const)
      sql.exec(
        "UPDATE hollows SET cycles_used = cycle_capacity - ? WHERE id = ?",
        left,
        id,
      );
    sql.exec("UPDATE hollows SET enabled = 0 WHERE id = 'fire-5_8'");
  });
const benched = club(
  "2026-12-13T10:00",
  sharpener,
  sharpening({
    reserved: {
      Hollander: "radius-1_2",
      Moreau: "radius-1_2",
      Jonesy: "radius-1_2",
      Germaine: "radius-5_8",
      Dunlop: "radius-5_8",
    },
  }),
  stock,
);
const all: Add = async (bench) => {
  bench.at("2026-12-17T20:07");
  await bench.command("hollows", [{ name: "manage", type: 1 }], "Hans");
  await bench.press("hollows:rings:all", "Hans");
};
const one =
  (hollow: string): Add =>
  async (bench) => {
    await all(bench);
    await bench.press("hollows:ring", "Hans", [hollow]);
  };
const ringScene = (title: string, ...acts: Add[]): Scene => ({
  page: "04",
  title,
  ...played(benched, acts),
});
const stats = press("sharpen:stats:overview");
const half = one("radius-1_2");
const low = one("radius-5_8");

const eight = [
  "1. Hollander, 1/2″",
  "2. Change to 5/8″",
  "3. Germaine, 5/8″",
  "4. Change to 1/2″",
  "5. Moreau, 1/2″",
  "6. Change to 7/16″",
  "7. Jonesy, 7/16″",
  "8. Change to 1″",
  "9. Mendoza, 1″",
  "10. Change to 1/2″",
  "11. Conway, 1/2″",
  "12. Goldberg, 1/2″",
  "13. Change to 3/8″",
  "14. Dunlop, 3/8″",
];

export default [
  scene("The next pair is one press", open),
  scene("Another hollow: the ring first", open, ...times(1)),
  scene("Then the pair, in the same place", open, ...times(2)),
  scene("Hollander's skates are not there", open, press("sharpen:skip")),
  scene(
    "Not sharpened, or not as booked",
    lastTime,
    open,
    ...times(6),
    press("sharpen:bench-more", ["other"]),
  ),
  scene("Add Walk-in", open, ...times(3), press("sharpen:walkin")),
  scene(
    "A Walk-in is on the list",
    open,
    ...times(3),
    ...walkIns,
    walkIn("Mendoza", "radius-1"),
  ),
  scene("Undo", open, ...times(1), press("sharpen:undo")),
  scene(
    "Another hollow than booked",
    open,
    ...times(5),
    press("sharpen:bench-more", ["other"]),
    (bench) => bench.submit({ actual_hollow: "radius-1_2" }, "Hans"),
  ),
  scene(
    "Cancel a reservation",
    open,
    press("sharpen:bench-more", ["drop"]),
    (bench) => bench.submit({ player: PEOPLE.Moreau.id }, "Hans"),
  ),
  scene("Cancel the session", open, press("sharpen:bench-more", ["cancel"])),
  scene(
    "The sharpener at the machine: Cancelled",
    open,
    press("sharpen:bench-more", ["cancel"]),
    press("sharpen:confirm-close"),
  ),
  scene(
    "Nobody left",
    open,
    ...times(8),
    press("sharpen:bench-more", [`no:${PEOPLE.Dunlop.id}`]),
  ),
  ...eight.map((title, at) => full(title, ...times(at))),
  scene("Create a session", (bench) => bench.command("sharpen", [], "Hans")),
  scene("Session created", make("Dec 31, 2026")),
  scene("A day nobody can read", make("Dec 32")),
  scene(
    "Hollow requests",
    asked,
    open,
    press("sharpen:bench-more", ["requests"]),
  ),
  ringScene("A ring's life", half),
  ringScene("Low", low),
  ringScene("Log sharpening", half, press("hollows:usage")),
  ringScene("Set ring life", half, press("hollows:more", ["remaining"])),
  ringScene("All rings, the worst first", all),
  ringScene("Replace a ring", low, press("hollows:replace")),
  ringScene("Logged", half, press("hollows:usage"), (bench) =>
    bench.submit({ uses: "1" }, "Hans"),
  ),
  ringScene("Out of use", one("fire-5_8")),
  full("Statistics", ...times(14), season, all, stats),
  full(
    "By hollow",
    ...times(14),
    season,
    all,
    stats,
    press("sharpen:stats:hollows"),
  ),
  full(
    "By member",
    ...times(14),
    season,
    all,
    stats,
    press("sharpen:stats:people"),
  ),
] satisfies Scene[];

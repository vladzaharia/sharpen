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
/** Sam skates on 1/2″ and reserves 3/8″: the hollow change that goes last. */
const change: Add = async (bench) => {
  await skates("Sam", "radius-1_2")(bench);
  await bench.press("sharpen:reserve", "Sam");
  await bench.submit({ hollow: "radius-3_8" }, "Sam");
  await bench.press("sharpen:confirm-hollow", "Sam");
};
const booked = sharpening({
  reserved: {
    Kim: "radius-1_2",
    Rae: "radius-5_8",
    Bo: "radius-1_2",
    Tay: "radius-7_16",
  },
});
/** Jo types a session into the form and sends it. */
const make =
  (date: string): Add =>
  async (bench) => {
    bench.at("2026-12-17T12:01");
    await bench.command("sharpen", [], "Jo");
    await bench.submit(
      {
        date,
        time: "7:00 PM",
        description: "Ice Owls vs Wolves",
        slots: "8",
        post_days_before: "2",
      },
      "Jo",
      // View the channel and send messages in it.
      "3072",
    );
  };
const asked: Add = (bench) =>
  bench.inServer((_, sql) => {
    for (const [at, player, note] of [
      [2, "Bo", "For Sun, Dec 20\nOnly for the tournament"],
      [1, "Sam", ""],
    ] as const)
      sql.exec(
        "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES (?, 'radius-5_16', ?, ?)",
        PEOPLE[player].id,
        note,
        at,
      );
  });
/** What a sharpener wrote about Tay's pair the last time. */
const lastTime: Add = (bench) =>
  bench.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO reservations (session_id, user_id, slot, hollow_id, completed_at, confirmation_note) VALUES ('last-time', ?, 1, 'radius-7_16', 1, 'nick near the left toe')",
      PEOPLE.Tay.id,
    );
  });
const press =
  (to: string, values?: string[]): Add =>
  (bench) =>
    bench.press(to, "Jo", values);
const open: Add = async (bench) => {
  bench.at("2026-12-17T20:01");
  await bench.press("sharpen:view", "Jo");
  await bench.press("sharpen:manage", "Jo");
};
const walkIn =
  (player: Person, hollow: string): Add =>
  async (bench) => {
    await bench.press("sharpen:walkin", "Jo");
    await bench.submit({ player: PEOPLE[player].id, hollow }, "Jo");
  };
const walkIns = [
  skates("Pat", "radius-1"),
  skates("Lu", "radius-1_2"),
  skates("Dee", "radius-1_2"),
];
const guests = [
  walkIn("Pat", "radius-1"),
  walkIn("Lu", "radius-1_2"),
  walkIn("Dee", "radius-1_2"),
];
/** One press: the pair that is next, or the ring it needs. */
const next: Add = async (bench) => {
  const own = bench.out.findLast((out) => out.reader === "Jo");
  const shown = JSON.stringify(own?.message);
  await bench.press(
    shown.includes("sharpen:ringon:") ? "sharpen:ringon" : "sharpen:done",
    "Jo",
  );
};
const times = (n: number): Add[] => Array.from({ length: n }, () => next);

const evening = (...adds: Add[]) =>
  club("2026-12-13T10:00", sharpener, rings, booked, change, ...adds);
/** The night, the acts, and then the sharpener's own message: the session's post changes too. */
const played = (seed: Add, acts: Add[]) =>
  stored(seed, async (bench) => {
    for (const act of acts) await act(bench);
    return bench.out.findLast((out) => out.reader === "Jo");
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
      Kim: "radius-1_2",
      Bo: "radius-1_2",
      Tay: "radius-1_2",
      Rae: "radius-5_8",
      Sam: "radius-5_8",
    },
  }),
  stock,
);
const all: Add = async (bench) => {
  bench.at("2026-12-17T20:07");
  await bench.command("hollows", [{ name: "manage", type: 1 }], "Jo");
  await bench.press("hollows:rings:all", "Jo");
};
const one =
  (hollow: string): Add =>
  async (bench) => {
    await all(bench);
    await bench.press("hollows:ring", "Jo", [hollow]);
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
  "1. Kim, 1/2″",
  "2. Change to 5/8″",
  "3. Rae, 5/8″",
  "4. Change to 1/2″",
  "5. Bo, 1/2″",
  "6. Change to 7/16″",
  "7. Tay, 7/16″",
  "8. Change to 1″",
  "9. Pat, 1″",
  "10. Change to 1/2″",
  "11. Lu, 1/2″",
  "12. Dee, 1/2″",
  "13. Change to 3/8″",
  "14. Sam, 3/8″",
];

export default [
  scene("The next pair is one press", open),
  scene("Another hollow: the ring first", open, ...times(1)),
  scene("Then the pair, in the same place", open, ...times(2)),
  scene("Kim's skates are not there", open, press("sharpen:skip")),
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
    walkIn("Pat", "radius-1"),
  ),
  scene("Undo", open, ...times(1), press("sharpen:undo")),
  scene(
    "Another hollow than booked",
    open,
    ...times(5),
    press("sharpen:bench-more", ["other"]),
    (bench) => bench.submit({ actual_hollow: "radius-1_2" }, "Jo"),
  ),
  scene(
    "Cancel a reservation",
    open,
    press("sharpen:bench-more", ["drop"]),
    (bench) => bench.submit({ player: PEOPLE.Bo.id }, "Jo"),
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
    press("sharpen:bench-more", [`no:${PEOPLE.Sam.id}`]),
  ),
  ...eight.map((title, at) => full(title, ...times(at))),
  scene("Create a session", (bench) => bench.command("sharpen", [], "Jo")),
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
    bench.submit({ uses: "1" }, "Jo"),
  ),
  ringScene("Out of use", one("fire-5_8")),
  full("Statistics", ...times(14), all, stats),
  full("By hollow", ...times(14), all, stats, press("sharpen:stats:hollows")),
  full("By member", ...times(14), all, stats, press("sharpen:stats:people")),
] satisfies Scene[];

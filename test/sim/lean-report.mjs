// Turns the raw output of `SIM_LEAN=<seeds> SIM_GAMES=48 SIM_RAW=<file> npm run sim:lineups` into the markdown tables.
// Usage: node test/sim/lean-report.mjs <raw.json> > report.md
import { readFileSync } from "node:fs";

const raw = JSON.parse(readFileSync(process.argv[2], "utf8"));
const per = raw.per.map((m) => new Map(m));
const N = per.length;
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
const sd = (x) => {
  const m = mean(x);
  return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1));
};
const se = (x) => sd(x) / Math.sqrt(x.length);
const get = (m, k) => m.get(k) ?? 0;
const ok = (x) => x.filter(Number.isFinite);
const pc = (x) => `${(100 * x).toFixed(1)}%`;
const ms = (xs, f = pc) => {
  const v = ok(xs);
  return v.length < 2 ? "n/a" : `${f(mean(v))} ± ${f(se(v))}`;
};
const diffCell = (a, b, f = pc) => {
  const d = a.map((x, i) => x - b[i]).filter(Number.isFinite);
  if (d.length < 2) return "n/a";
  const up = d.filter((x) => x > 0).length;
  return `${mean(d) >= 0 ? "+" : ""}${f(mean(d))} ± ${f(se(d))} (${up}/${d.length} up)`;
};
const ratio = (num, den) =>
  per.map((m) => (get(m, den) > 0 ? get(m, num) / get(m, den) : Number.NaN));
const table = (head, rows) =>
  `| ${head.join(" | ")} |\n|${head.map(() => "---").join("|")}|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n`;

const ARMS = [
  [
    "default",
    "Spec formula, default rates (1.23, 0.54, 1.01, 0.98 times the pool mean)",
  ],
  [
    "fitted",
    "Spec formula, rates fitted on the true roles of the other half of the teams",
  ],
  [
    "NB",
    "Reference: the simulation's calibrated negative-binomial rule (sim-final.md table 4)",
  ],
];
const SETTINGS = [
  "spec (0.8, 0.4, shrink 0.7)",
  "(0.85, 0.35)",
  "(0.9, 0.3)",
  "shrink 0.5",
  "shrink 1.0",
];
const BINS = ["3-5", "6-9", "10-14", "15-24", "25+", "10+", "all"];
const key = (arm, set, bin, f) => `${arm}|${set}|${bin}|${f}`;
const stat = (arm, set, bin) => {
  const n = (f) => per.map((m) => get(m, key(arm, set, bin, f)));
  const cnt = (f) => per.map((m) => get(m, key(arm, set, bin, f)));
  const r = (a, b) =>
    per.map((m) =>
      get(m, key(arm, set, bin, b)) > 0
        ? get(m, key(arm, set, bin, a)) / get(m, key(arm, set, bin, b))
        : Number.NaN,
    );
  const lean = per.map(
    (m) => get(m, key(arm, set, bin, "Fn")) + get(m, key(arm, set, bin, "Dn")),
  );
  const leanRight = per.map(
    (m) =>
      get(m, key(arm, set, bin, "Fright")) +
      get(m, key(arm, set, bin, "Dright")),
  );
  return {
    n: n("n"),
    rule: r("rule", "n"),
    fwd: r("fwd", "n"),
    share: per.map((m, i) =>
      get(m, key(arm, set, bin, "n")) > 0
        ? lean[i] / get(m, key(arm, set, bin, "n"))
        : Number.NaN,
    ),
    right: per.map((m, i) =>
      lean[i] > 0 ? leanRight[i] / lean[i] : Number.NaN,
    ),
    fShare: r("Fn", "n"),
    fRight: r("Fright", "Fn"),
    dShare: r("Dn", "n"),
    dRight: r("Dright", "Dn"),
    cnt,
  };
};
const seedsAtLeast = (xs, t) =>
  `${ok(xs).filter((x) => x >= t).length}/${ok(xs).length}`;

let out = `# P7b-2 measurement: does the lean clear its gates, and does placement improve lineups\n\n`;
out += `Seeds: ${raw.seeds.join(", ")} (${N} seeds, ${raw.games} rounds each, 50 teams, simulation as on main). Cells: mean over seeds ± standard error (sd over seeds divided by the square root of ${N}). "up" counts the seeds in which the first quantity is above the second.\n\n`;
out += `Prototype: test/sim/lean.ts (spec section 3 formula and swap rule). Stat lines are the stored-sheet rows of all skaters before the round, scored at rounds 4, 8, ..., ${raw.games} (a skater appears once per round of observation, so counts are skater-observations). Each skater is scored by rates or a model fitted on the other half of the teams.\n\n`;

out += `## 1. Table 4 again, by games played\n\n`;
for (const [arm, label] of ARMS) {
  out += `### ${arm}: ${label}\n\n`;
  const set = SETTINGS[0];
  out += table(
    [
      "games played",
      "skaters per seed",
      "P(F) rule",
      "always forward",
      "rule minus always-F",
      "confident (outside [0.4, 0.8])",
      "confident right",
      "lean F: share / right",
      "lean D: share / right",
    ],
    BINS.map((b) => {
      const s = stat(arm, set, b);
      return [
        b,
        ms(s.n, (x) => x.toFixed(0)),
        ms(s.rule),
        ms(s.fwd),
        diffCell(s.rule, s.fwd),
        ms(s.share),
        ms(s.right),
        `${ms(s.fShare)} / ${ms(s.fRight)}`,
        `${ms(s.dShare)} / ${ms(s.dRight)}`,
      ];
    }),
  );
  out += "\n";
}

out += `## 2. Sensitivity, skaters with 10 or more games\n\n`;
out += `Gate: confident leans right at least 85% of the time. "Seeds at 85%" counts seeds whose confident-lean accuracy reaches 85%.\n\n`;
const rows2 = [];
let best = null;
for (const [arm] of ARMS)
  for (const set of SETTINGS) {
    if (arm === "NB" && set.startsWith("shrink")) continue;
    const s = stat(arm, set, "10+");
    const row = [
      arm,
      set,
      ms(s.rule),
      ms(s.share),
      ms(s.right),
      seedsAtLeast(s.right, 0.85),
      `${ms(s.dShare)} / ${ms(s.dRight)}`,
      `${ms(s.fShare)} / ${ms(s.fRight)}`,
    ];
    rows2.push(row);
    const r = mean(ok(s.right));
    const sh = mean(ok(s.share));
    if (r >= 0.85 && (!best || sh > best.sh)) best = { arm, set, r, sh };
  }
out += table(
  [
    "rule",
    "setting",
    "P(F) accuracy",
    "skaters labelled",
    "labelled right",
    "seeds at 85%",
    "D lean: share / right",
    "F lean: share / right",
  ],
  rows2,
);
out += `\nBest setting whose mean accuracy reaches 85%: ${best ? `${best.arm}, ${best.set}: ${pc(best.r)} right, labels ${pc(best.sh)} of skaters with 10+ games` : "none of the settings reaches 85%"}.\n\n`;
out += `Per games-played bin, the confident-lean accuracy of every setting:\n\n`;
const rows2b = [];
for (const [arm] of ARMS)
  for (const set of SETTINGS) {
    if (arm === "NB" && set.startsWith("shrink")) continue;
    rows2b.push([
      arm,
      set,
      ...["10-14", "15-24", "25+"].map((b) => {
        const s = stat(arm, set, b);
        return `${ms(s.right)} on ${ms(s.share)}`;
      }),
    ]);
  }
out += table(
  [
    "rule",
    "setting",
    "10-14: right on share",
    "15-24: right on share",
    "25+: right on share",
  ],
  rows2b,
);
out += "\n";

out += `## 3. Placement: what the swap does to lineups\n\n`;
out += `Replayed on every team-game from round 10 on in the simulation's own world (${raw.games - 10} rounds x 50 teams per seed), from the engine's input and result for that game. Lean needs 10+ games, spec thresholds (0.8, 0.4, shrink 0.7). Candidates: dressed, unlocked, no stated position (empty ranks) and, in the spec rule, no previous slot. Pairs are taken in personId order. The swap is applied in two ways. Where the engine itself, rerun with each mover forbidden the seat they leave, reproduces exactly the swap with nobody else changing side or sitting, that rerun is the lineup (stage 2 rebalances the new forward group). Otherwise the two skaters exchange seats (same line and slot) in the engine's final lineup and nobody else moves. Who sits is asserted unchanged for every changed game.\n\n`;
out += `Variants: share = share of skaters with no stated position (30% or all); "relaxed" ignores the no-previous condition (an upper bound on the spec rule).\n\n`;
const VARS = [
  ["s30", "30% unstated, spec rule"],
  ["s100", "all unstated, spec rule"],
  ["s100r", "all unstated, previous slot ignored"],
];
const rows3 = [];
const rows3b = [];
const rows3c = [];
for (const [arm] of ARMS.slice(0, 2))
  for (const [v, vl] of VARS) {
    const t = `${arm}|${v}|`;
    const c = (f) => per.map((m) => get(m, t + f));
    const sw = c("swaps");
    const share = per.map((m) => get(m, t + "changed") / get(m, t + "games"));
    const q = (a, b) =>
      per.map((m, i) => (sw[i] > 0 ? get(m, t + a) / sw[i] : Number.NaN));
    const delta = per.map((m, i) =>
      sw[i] > 0 ? get(m, t + "seatedRight.delta") / sw[i] : Number.NaN,
    );
    rows3.push([
      arm,
      vl,
      ms(
        per.map((m) => get(m, t + "eligible") / get(m, t + "games")),
        (x) => x.toFixed(2),
      ),
      ms(per.map((m) => get(m, t + "gamesWithLean") / get(m, t + "games"))),
      ms(share),
      ms(
        per.map((m, i) => (sw[i] / get(m, t + "games")) * 100),
        (x) => x.toFixed(1),
      ),
      ms(sw, (x) => x.toFixed(0)),
    ]);
    rows3b.push([
      arm,
      vl,
      ms(q("toD.trueD")),
      ms(q("toD.trueF")),
      ms(q("toF.trueF")),
      ms(q("toF.trueD")),
      ms(q("swap.fix")),
      ms(q("swap.break")),
      ms(q("swap.same")),
      ms(delta, (x) => x.toFixed(3)),
      `${ok(delta).filter((x) => x > 0).length}/${ok(delta).length}`,
    ]);
    const sp = (kind, arm2, pre) =>
      per.map(
        (m) =>
          get(m, `${t}${pre}b.${kind}.${arm2}`) /
          get(m, `${t}${pre}br.${kind}.${arm2}`),
      );
    const bd = (kind, pre) =>
      per.map(
        (m) =>
          (get(m, `${t}${pre}b.${kind}.lean`) -
            get(m, `${t}${pre}b.${kind}.base`)) /
          Math.max(1, get(m, `${t}${pre === "c" ? "cn" : "n"}.${kind}`)),
      );
    for (const [pre, scope] of [
      ["", "all games"],
      ["c", "changed games"],
    ]) {
      const cell = (kind) => {
        const a = sp(kind, "base", pre);
        const b = sp(kind, "lean", pre);
        const d = b.map((x, i) => x - a[i]).filter(Number.isFinite);
        const better = d.filter((x) => x < 0).length;
        return `${ms(a, (x) => x.toFixed(3))} to ${ms(b, (x) => x.toFixed(3))}; change ${mean(d) >= 0 ? "+" : ""}${mean(d).toFixed(4)} ± ${se(d).toFixed(4)} (${better}/${d.length} seeds lower)`;
      };
      rows3c.push([arm, vl, scope, cell("F"), cell("D")]);
    }
  }
out += `### 3a. How often does a lineup change\n\n`;
out += table(
  [
    "rule",
    "variant",
    "candidates per game",
    "games with a leaning candidate",
    "games changed",
    "swaps per 100 games",
    "swaps per seed",
  ],
  rows3,
);
out += `\nShare of changed games where the engine's own stage 2, rerun with the two movers forbidden their old seat, reproduces the swap with nobody else changing side or sitting (the lineup used for 3c and 3d; otherwise the plain seat exchange is used): ${["default", "fitted"].flatMap((arm) => VARS.map(([v, vl]) => `${arm}, ${vl}: ${ms(per.map((m) => get(m, `${arm}|${v}|rebuilt.ok`) / Math.max(1, get(m, `${arm}|${v}|rebuilt.tried`))))}`)).join("; ")}.\n`;
out += `\n### 3b. Are the swaps right by the simulation's true roles\n\n`;
out += `Per swap, one skater moves to defence and one to forward. Seat right: the skater's true role equals the seat. "Net right" is the change in correctly seated skaters per swap (range -2 to +2); fix: both end in their true seat, break: both end out of it, same: the swap trades two mismatches or two matches and changes the count by nothing.\n\n`;
out += table(
  [
    "rule",
    "variant",
    "to defence: true D",
    "to defence: true F",
    "to forward: true F",
    "to forward: true D",
    "fix (+2)",
    "break (-2)",
    "same (0)",
    "net right per swap",
    "seeds above 0",
  ],
  rows3b,
);
out += `\n### 3c. Line-skill spread (true skill; sum of squared deviations of unit means over the same measure under random order of the same people; lower is more even lines)\n\n`;
out += table(
  [
    "rule",
    "variant",
    "scope",
    "forwards: base to lean",
    "defence: base to lean",
  ],
  rows3c,
);
const seated = [];
for (const [arm] of ARMS.slice(0, 2))
  for (const [v, vl] of VARS) {
    const t = `${arm}|${v}|`;
    const b = per.map((m) => get(m, t + "seated.base") / get(m, t + "dressed"));
    const l = per.map((m) => get(m, t + "seated.lean") / get(m, t + "dressed"));
    seated.push([arm, vl, ms(b), ms(l), diffCell(l, b)]);
  }
out += `\n### 3d. Dressed skaters seated in their true role\n\n`;
out += table(
  ["rule", "variant", "without the swap", "with the swap", "difference"],
  seated,
);

out += `\n## 4. How many real skaters this could touch\n\n`;
out += `The source of the division data (the league's team statistics pages) has no position column: no row carries a stated position, so every division skater has none. The two committed team pages (test/fixtures/khl/division_team_stats_22824.html and _24004.html, 10B, read 2026-12-10) hold 42 skaters; 9 of them (21.4%) have 10 or more games, 33 have fewer (games 1 to 9, median 8). design.md I.6 gives 10A: 130 skaters, median 8 games of about 11 played.\n\n`;
out += table(
  ["scope", "skaters", "10+ games", "share"],
  [
    ["committed 10B team pages (22824)", "19", "7", "36.8%"],
    ["committed 10B team pages (24004)", "23", "2", "8.7%"],
    ["both pages", "42", "9", "21.4%"],
    [
      "simulation at round 13, skaters with a game (calibrated to 10A)",
      ms(
        per.map((m) => get(m, "share.played")),
        (x) => x.toFixed(0),
      ),
      ms(
        per.map((m) => get(m, "share.gp10")),
        (x) => x.toFixed(0),
      ),
      ms(ratio("share.gp10", "share.played")),
    ],
  ],
);
out += `\nThe placement step acts only on Sharpen's own dressed skaters with no stated position (no rank on the roster) and no previous slot; the division data cannot say how many of those there are. Games with such a candidate in the simulation are in table 3a.\n`;
process.stdout.write(out);

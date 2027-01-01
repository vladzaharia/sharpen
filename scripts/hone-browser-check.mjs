// @ts-check

// The one command for the Hone+ browser check; the scenes are in scripts/hone-check/.
// The two real apps share coaching screens but never share player and staff API grants.
import assert from "node:assert/strict";
import { assertReadable } from "./browser-media.mjs";
import { webkit } from "./browsers.mjs";
import { dealer, takeShard } from "./ci/deal.mjs";
import { browser, open, origin, sizes } from "./gameday-harness.mjs";
import { mockHone } from "./hone-browser-fixture.mjs";
import {
  bareDate,
  clippedDate,
  oneDate,
  scrimmages,
} from "./hone-check/date.mjs";
import {
  button,
  capture,
  checkHealth,
  checkSafari,
  checkWatch,
  clipIce,
  enter,
  gated,
  heading,
  leagueGoals,
  openFilm,
  readAgain,
  recordPlayer,
  recordRoom,
  replayControls,
  shiftControls,
  thumbsOnAPlay,
  whichWay,
} from "./hone-check/frame.mjs";
import {
  finalReview,
  ownShifts,
  player,
  skatingReview,
  staffReview,
} from "./hone-check/reviews.mjs";
import { shownStrength, skatingFigures } from "./hone-check/scouting.mjs";
import {
  checkTrainingFromHome,
  draftKeepsTeam,
  practice,
  practiceDraft,
  savedInRally,
  savedSession,
  teamPractice,
  trainingLinks,
} from "./hone-check/training.mjs";
import { checkFigures, checkNumbers } from "./hone-figures-check.mjs";
import { checkGoalie, checkHeld } from "./hone-goalie-check.mjs";
import { checkIce } from "./hone-ice-check.mjs";
import { checkLearning, checkTeaching } from "./hone-learning-check.mjs";
import { visitHone, workoutsPlace } from "./hone-menu.mjs";
import {
  checkGameReplay,
  checkLostSignal,
  checkOpenWithoutSignal,
  checkPictureDrag,
  checkTealOnBlack,
} from "./hone-replay-check.mjs";
import { checkScouting, checkTheirSkating } from "./hone-scout-check.mjs";
import {
  checkKeyboard,
  checkSessions,
  checkSharing,
} from "./hone-session-check.mjs";
import { checkTaps } from "./hone-taps-check.mjs";
import {
  checkAway,
  checkCoaching,
  checkNet,
  checkPlan,
  checkProgress,
  checkWorkout,
} from "./hone-training-check.mjs";
import { zone } from "./player-checks/fixture.mjs";
import { tally } from "./tally.mjs";

// `--shard=2/3` runs the second of three hands, each with about as much to do.
const mine = dealer(takeShard(), 10);
const all = tally();
const parts = {
  ...all,
  run: async (name, part) => (mine(name) ? all.run(name, part) : undefined),
};
/** HONE_ONLY=<name of a scene's function> runs that one alone.
 * @param {typeof sizes[number] | undefined} size @param {Scenario} options @param {(t:Harness,requests:Traffic,options:Scenario)=>Promise<void>} run */
async function check(size, options, run) {
  assert.ok(size);
  if (process.env.HONE_ONLY && run.name !== process.env.HONE_ONLY) return;
  const name = `Hone ${size[0]} ${options.staff ? "Rally" : "Stride"} ${run.name}`;
  if (await parts.run(name, () => scene(size, options, run)))
    console.log(name, "ok");
}

/** HONE_ENGINE=webkit walks the same scenes in Safari's engine. */
const safari =
  process.env.HONE_ENGINE === "webkit" ? await webkit.launch() : undefined;

/** @param {typeof sizes[number]} size @param {Scenario} options @param {(t:Harness,requests:Traffic,options:Scenario)=>Promise<void>} run */
async function scene(size, options, run) {
  const t = await open(size, undefined, {
    hasTouch: size[0] === "phone",
    timezoneId: zone,
    ...(safari && { engine: safari }),
  });
  try {
    const traffic = await mockHone(t, origin, options);
    // The mock lists one team; a scenario may add to it.
    options.setup?.(t.server);
    await enter(t, options, traffic);
    assert.deepEqual(
      traffic.replays.filter((read) => read.kind === "movie"),
      [],
      "The hub must not prefetch film",
    );
    await run(t, traffic, options);
  } catch (error) {
    await capture(t, `failed-${run.name}`).catch(() => {});
    throw error;
  } finally {
    await t.context.close();
  }
}

const checkDraftTeam = () =>
  check(
    sizes[0],
    {
      tier: "plus",
      staff: true,
      setup: (s) => {
        s.teams = [
          ...s.teams,
          { id: "t-other", name: "Other Team", logo: null },
        ];
      },
    },
    draftKeepsTeam,
  );

/** @param {typeof sizes[number]} size */
async function checkScrimmages(size) {
  for (const staff of [false, true])
    await check(size, { archive: true, staff, tier: "plus" }, scrimmages);
}

async function runChecks() {
  if (process.argv.length === 2 || process.argv.includes("--safari")) {
    await parts.run("Hone film in Safari", checkSafari);
    if (process.argv.includes("--safari")) return;
  }
  if (process.argv.includes("--training")) return checkTraining();
  if (process.argv.includes("--draft"))
    return parts.run("Hone draft team", checkDraftTeam);
  if (process.argv.includes("--clip-ice") || process.argv.length === 2) {
    for (const size of [sizes[0], sizes[2]])
      await check(size, { tier: "plus", drawn: true }, clipIce);
    if (process.argv.includes("--clip-ice")) return;
  }
  if (process.argv.includes("--goalie") || process.argv.length === 2) {
    for (const size of sizes) {
      await check(
        size,
        { tier: "plus", starter: true, goalie: true, scenario: "quiet-ice" },
        checkGoalie(capture),
      );
      for (const staff of [false, true])
        await check(
          size,
          { tier: "plus", starter: true, staff, goalie: true },
          checkHeld(capture),
        );
      if (size[0] === "tablet")
        await check(
          size,
          { tier: "plus", starter: true, staff: true, goalie: true },
          checkGoalie(capture),
        );
    }
    if (process.argv.includes("--goalie")) return;
  }
  if (process.argv.includes("--skating")) {
    for (const size of sizes)
      await check(
        size,
        { tier: "plus", archive: true, learning: true, skating: true },
        skatingReview,
      );
    return;
  }
  for (const size of [sizes[0], sizes[2]])
    for (const staff of [false, true])
      await check(size, { tier: "plus", staff }, checkFigures);
  for (const size of sizes)
    for (const staff of size === sizes[1] ? [true] : [true, false])
      await check(size, { tier: "plus", drawn: true, staff }, checkNumbers);
  if (process.argv.includes("--figures")) return;
  for (const size of sizes)
    await check(size, { tier: "plus", drawn: true, record: true }, checkTaps);
  for (const size of sizes)
    await check(size, { tier: "plus", drawn: true, found: true }, leagueGoals);
  await check(sizes[0], { tier: "plus", legacyLogs: true }, savedInRally);
  await check(sizes[0], { tier: "plus", rates: true }, thumbsOnAPlay);
  for (const size of [sizes[0], sizes[2]])
    for (const staff of [false, true])
      await check(
        size,
        { tier: "plus", rates: true, staff, sends: staff, found: true },
        oneDate,
      );
  await check(sizes[0], { tier: "plus" }, bareDate);
  for (const size of [sizes[0], sizes[2] ?? sizes[1]])
    await check(
      size,
      {
        tier: "plus",
        drawn: true,
        archive: true,
        learning: true,
        clipped: true,
      },
      clippedDate,
    );
  for (const size of [sizes[0], sizes[2] ?? sizes[1]])
    await check(
      size,
      {
        tier: "plus",
        drawn: true,
        archive: true,
        learning: true,
        skating: true,
        clipped: false,
      },
      ownShifts,
    );
  await parts.run("Hone Stride watch", () => checkWatch(false));
  await parts.run("Hone Rally watch", () => checkWatch(true));
  for (const staff of [false, true]) {
    for (const phone of /** @type {const} */ (["iOS", "Android"]))
      await parts.run(
        `Hone ${phone} ${staff ? "Rally" : "Stride"} workouts`,
        () => checkHealth(phone, staff),
      );
  }
  const replayOnly = process.argv.includes("--replay");
  if (!replayOnly) {
    await check(
      sizes[2],
      { tier: "plus", archive: true, learning: true, skating: true },
      skatingReview,
    );
    const studyOnly = process.argv.includes("--study");
    for (const size of sizes)
      for (const staff of [false, true])
        if (
          studyOnly ||
          (size[0] === "phone" && !staff) ||
          (size[0] === "desktop" && staff)
        )
          await check(
            size,
            {
              staff,
              tier: "plus",
              archive: true,
              learning: true,
              scenario: staff ? "day" : "quiet-ice",
            },
            checkTeaching(capture),
          );
    if (studyOnly) return;
    for (const size of sizes)
      for (const staff of [false, true])
        await check(
          size,
          {
            staff,
            tier: "plus",
            learning: true,
            theme: size[0] === "tablet" ? "team-light" : "app",
          },
          checkLearning(capture),
        );
    if (process.argv.includes("--learning")) return;
  }
  for (const size of [sizes[0], sizes[2]]) {
    await check(size, { tier: "plus", drawn: true }, replayControls);
    await check(
      size,
      { tier: "plus", drawn: true, record: true },
      recordPlayer,
    );
    await check(size, { tier: "plus", drawn: true, record: true }, recordRoom);
    await check(size, { tier: "plus", drawn: true, record: true }, readAgain);
    for (const [run, extra] of [
      [checkPictureDrag, {}],
      [checkLostSignal, {}],
      [checkOpenWithoutSignal, { openIce: true }],
    ])
      await check(size, { tier: "plus", ...extra }, async (t) => {
        await openFilm(t);
        await run(t);
      });
    await check(size, { tier: "plus", archive: true }, shiftControls);
    await check(size, { tier: "plus", archive: true, ends: true }, whichWay);
    await check(size, { tier: "plus", theme: "team-light" }, async (t) => {
      await openFilm(t);
      await checkTealOnBlack(t);
    });
  }
  for (const size of sizes) {
    await checkScrimmages(size);
    if (replayOnly) {
      for (const staff of [false, true])
        await check(
          size,
          { staff, tier: "plus", jerseyFrames: true },
          async function replay(t, traffic, options) {
            await checkGameReplay(t, traffic, options, capture);
          },
        );
      continue;
    }
    await check(
      size,
      {
        tier: "plus",
        theme: size[0] === "tablet" ? "team" : "app",
        jerseyFrames: true,
      },
      player,
    );
    await check(
      size,
      {
        staff: true,
        tier: "plus",
        theme: size[0] === "phone" ? "team" : "app",
      },
      staffReview,
    );
  }
  if (replayOnly) return checkAccess();
  return checkTraining();
}

async function checkTraining() {
  for (const [i, size] of sizes.entries()) {
    const staff = i === 1;
    await check(size, { tier: "plus", staff, openIce: true }, checkIce);
    await check(size, { tier: "plus", staff }, trainingLinks);
    await check(
      size,
      { tier: "plus", staff: true, scouting: true },
      checkScouting,
    );
    await check(
      size,
      {
        tier: "plus",
        staff: true,
        figures: skatingFigures,
        strength: shownStrength,
      },
      checkTheirSkating,
    );
    await check(size, { tier: "plus", staff }, checkCoaching(capture));
    await check(size, { tier: "plus", staff, goalie: true }, checkNet(capture));
    await check(size, { tier: "plus" }, checkAway(capture));
    await check(size, { tier: "plus", staff: true }, teamPractice);
  }
  for (const staff of [false, true]) {
    for (const theme of /** @type {const} */ (["team-light", "team-dark"])) {
      await check(
        sizes[0],
        { staff, tier: "plus", theme },
        async function kits(t) {
          await capture(t, `${staff ? "rally" : "stride"}-${theme}`);
          const library = staff ? "OnIce Training" : "TrainAway Training";
          await visitHone(t.page, library);
          if (staff) await heading(t.page, library);
          else await workoutsPlace(t.page);
          // The tab that says which part of the library shows.
          const tabs = staff
            ? `[role="radiogroup"][aria-label="${library}"]`
            : 'nav[aria-label="Workouts"]';
          await assertReadable(
            t.page,
            `${tabs} .ui-slab__option:has(:checked)`,
            `Selected library in ${theme}`,
            // A slab fills the one chosen from a layer of its own.
            `${tabs} .ui-slab__thumb > i`,
          );
          await button(t.page, "Filters").click();
          assert.equal(await button(t.page, "All").count(), 0);
        },
      );
    }
  }
  await parts.run("Hone training from home", checkTrainingFromHome);
  await check(
    sizes[0],
    { tier: "plus", progress: true },
    checkProgress(capture),
  );
  await check(
    sizes[2],
    { tier: "plus", progress: true, staff: true, goalie: true },
    checkProgress(capture),
  );
  await check(sizes[0], { tier: "plus" }, checkWorkout(capture));
  await check(sizes[2], { tier: "plus" }, checkWorkout(capture));
  await check(sizes[0], { tier: "plus" }, practiceDraft);
  await parts.run("Hone draft team", checkDraftTeam);
  await check(sizes[0], { tier: "plus" }, checkPlan(capture));
  await check(sizes[2], { tier: "plus" }, checkPlan(capture));
  await check(sizes[0], { staff: true }, savedSession);
  await check(sizes[0], {}, checkSessions);
  await check(sizes[1], { staff: true, tier: "plus" }, checkSessions);
  await check(sizes[0], { staff: true }, checkSessions);
  await check(sizes[0], { tier: "plus" }, checkSharing(capture));
  await check(sizes[2], { staff: true }, checkSharing(capture));
  await check(sizes[0], { tier: "plus" }, checkKeyboard(capture));
  await check(sizes[0], { staff: true }, checkKeyboard(capture));
  for (const size of sizes)
    await check(
      size,
      { tier: "plus", scenario: "final", jerseyFrames: true },
      finalReview,
    );
  await check(sizes[0], {}, practice);
  await check(sizes[2], {}, practice);
  await checkAccess();
}

async function checkAccess() {
  await check(sizes[0], { tier: "training" }, gated);
  await check(sizes[1], { tier: "plus" }, gated);
  await check(sizes[2], { staff: true }, gated);
}

try {
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
    "Use a local preview.",
  );
  if (process.argv.includes("--scrimmages")) {
    const only = process.env.HONE_SIZE;
    for (const size of sizes) {
      if (only && size[0] !== only) continue;
      await checkScrimmages(size);
      // As in the whole walk: the two ends of the room, not its middle.
      if (size[0] === "tablet") continue;
      await check(size, { tier: "plus", archive: true }, shiftControls);
      await check(size, { tier: "plus", archive: true, ends: true }, whichWay);
    }
  } else await runChecks();
} finally {
  await safari?.close();
  await browser.close();
}
parts.end();

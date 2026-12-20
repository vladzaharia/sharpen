// @ts-check
import assert from "node:assert/strict";
import topics from "../src/team/coaching/topics.json" with { type: "json" };
import { gameId } from "./hone-replay-fixture.mjs";

/** @typedef {import("./hone-browser-fixture.mjs").Hub} Hub */
/** @typedef {import("../src/team/coaching/learning-types").Opportunity} Opportunity */
/** @typedef {import("../src/team/coaching/learning-types").LearningSample} Sample */

/** @param {Hub} data @param {boolean} staff */
export function filmPractice(data, staff) {
  assert.ok(
    data.plus &&
      data.next &&
      data.last &&
      data.evidence &&
      data.replays?.length,
  );
  const last = data.last;
  const { team, personal } = data.evidence;
  data.evidence.group = team;
  const f = staff ? team[0] : personal[0];
  const home = team[0];
  assert.ok(f && home);
  const topic = topics[f.key];
  const count = staff ? 3 : 2;
  /** @type {Sample[]} */
  const history = f.games.map((g) => {
    const [good, bad] = g.clips;
    const common = {
      kind: /** @type {const} */ ("clip"),
      subject: /** @type {"team"|"personal"} */ (staff ? "team" : "personal"),
      key: f.key,
      game: g.id,
    };
    return {
      game: g.id,
      title: g.title,
      startsAt: g.at,
      count: { hits: g.hits, seen: g.seen, unclear: g.unclear },
      jump: bad && {
        ...common,
        watch: bad.id,
        at: bad.at,
        matched: bad.matched,
      },
      other: good && {
        ...common,
        watch: good.id,
        at: good.at,
        matched: good.matched,
      },
    };
  });
  const first = history[0],
    old = history[1];
  assert.ok(first && old);
  /** @type {Opportunity} */
  const decision = {
    id: "0".repeat(16),
    title: topic.name,
    role: "skater",
    key: f.key,
    source: staff ? "team" : "personal",
    samples: history,
    lesson: {
      cue: topic.action,
      check: staff
        ? "Was the blade visible before the pass?"
        : "Did the puck cross before the supporting skater?",
      ice: { i: topic.drill, count, net: false, detail: `${count}s` },
      away: 9,
      awayFocus: "Keep the knee over the skate as you settle on one foot.",
    },
  };
  /** @type {Opportunity} */
  const pass = {
    id: "1".repeat(16),
    title: "Pass",
    kind: "pass",
    role: "skater",
    source: "highlight",
    lesson: {
      cue: "Watch for a lane to pass the puck back.",
      check: "After passing, skate two strides into space and show your blade.",
      ice: { i: 24, count: 2, net: false, detail: "2s" },
      away: 4,
      awayFocus: "Stay low as your weight moves to the receiving side.",
    },
    samples: [
      {
        game: last.id,
        title: last.title,
        startsAt: last.startsAt,
        jump: { kind: "replay", id: gameId, at: 14, highlight: "pass" },
      },
    ],
  };
  data.learning = { cards: [decision, pass], version: "a".repeat(24) };
  if (!staff) {
    const start = pass.samples[0];
    assert.ok(start);
    data.learning.team = {
      id: pass.id,
      baseline: start,
      since: data.now - 3600,
    };
    data.learning.personal = {
      id: decision.id,
      baseline: old,
      latest: first,
      since: old.startsAt + 3600,
      practice: { ice: 2, away: 1 },
    };
  } else {
    assert.ok(data.draft?.lines?.[0] && data.draft.comparison);
    data.studyKits = [
      {
        id: gameId,
        startsAt: last.startsAt,
        title: last.title,
        choices: [4, 9, 14],
        ourSide: "home",
        version: "d".repeat(24),
      },
    ];
    data.draftRoster = {
      game: data.next.id,
      team: data.team,
      revision: data.draft.revision,
      version: data.draft.evidenceVersion,
      labels: [
        ["L1C", "Kim Lee"],
        ["L1W1", "Sam Ortiz"],
        ["L1W2", "Jo Park"],
      ],
    };
    data.draft.lines[0] = {
      ...data.draft.lines[0],
      sharedIce: undefined,
      connected: {
        days: 3,
        seconds: 141,
        at: 14,
        source: gameId,
        slots: ["L1C", "L1W1"],
      },
    };
    const unit = {
      key: home.key,
      games: 3,
      hits: 7,
      seen: 10,
      unclear: 1,
      example: { clip: "team-0", game: last.id, at: 37 },
      contrast: { clip: "team-1", game: last.id, at: 92 },
    };
    data.draft.units = [{ ...unit, slots: ["L1C", "L1W1"] }];
    data.draft.matchup = {
      games: 3,
      pressure: "two",
      matched: 9,
      attempts: 12,
      unclear: 2,
      reviewedOnly: true,
    };
  }
}

/** @param {Hub} data @param {import("./hone-browser-fixture.mjs").Write} body @param {boolean} staff */
export function focusChange(data, body, staff) {
  assert.ok(data.plus && data.learning);
  if (body.action === "study-colors") {
    const kit = data.studyKits?.[0];
    assert.ok(
      staff && kit && body.id === kit.id && body.version === kit.version,
    );
    assert.ok(body.home !== body.away || body.home === null);
    kit.home = body.home ?? undefined;
    kit.away = body.away ?? undefined;
    kit.version = "e".repeat(24);
    return;
  }
  assert.ok(body.action === "focus" && body.version === data.learning.version);
  const picked = data.learning.cards.find((c) => c.id === body.id);
  const slot = staff ? "team" : "personal";
  if (picked) {
    const baseline = picked.samples[0];
    assert.ok(
      baseline &&
        (!staff || picked.source === "team" || picked.source === "highlight"),
    );
    data.learning[slot] = { id: picked.id, since: data.now, baseline };
  } else {
    assert.equal(body.id, null);
    delete data.learning[slot];
  }
  data.learning.version =
    data.learning.version === "a".repeat(24) ? "b".repeat(24) : "c".repeat(24);
}

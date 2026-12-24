import { describe, expect, it } from "vitest";
import {
  type Agenda,
  type Commitment,
  deviceKey,
  type Plan,
} from "../../../src/mobile/model";
import {
  checkRange,
  clashes,
  defaults,
  driveKey,
  minutes,
  planned,
  readPreferences,
  refreshOptions,
  tripTimes,
} from "../../../src/mobile/planner";
import type { IceSession } from "../../../src/player/views";
import {
  calendarPlan,
  canEstimate,
  canFollow,
  firstTrip,
  namedPlan,
  planGuide,
  previewTrip,
  savedDrive,
  upcoming,
  withDrive,
} from "./plans";

const start = Date.parse("2027-01-17T06:00:00Z");
const end = start + 75 * minutes;
const at = start - 4 * 3600_000;
const game: Commitment = {
  teamId: "t1",
  gameId: "game-id",
  dressMinutes: 15,
  role: "skater",
  plan: {
    id: "game-game-id",
    kind: "game",
    start,
    end,
    zone: "America/Los_Angeles",
    title: "Hawks vs Storm",
    place: "West",
    confirmed: true,
    cancelled: false,
  },
};
const data = (...entries: Commitment[]): Agenda => ({
  at,
  from: at - 12 * 3600_000,
  to: at + 8 * 86400_000,
  scope: "abc",
  guild: "100000000000000001",
  app: "player",
  zone: game.plan.zone,
  expires: at + 86400_000,
  entries,
  teams: [{ id: "t1", name: "Hawks" }],
});
const prefs = defaults("player");
const book: Commitment = {
  gameId: "game-id",
  plan: {
    ...game.plan,
    id: "sharpening",
    kind: "sharpening",
    start: start - 65 * minutes,
    end: start - 60 * minutes,
  },
};
const busy = (plans: Plan[]) => plans.filter((p) => p.kind === "busy");
describe("Calendar trip details", () => {
  const target = {
    gameId: "game-id",
    startsAt: start / 1000,
    endsAt: end / 1000,
  };
  const current = (agenda = data(game, book)) => ({
    agenda,
    snapshot: planned(agenda, prefs),
    native: true,
    checkedAt: agenda.at,
    failed: false,
  });
  const { guild } = data();

  it("uses the phone's actual game or practice, including any linked drop-off", () => {
    for (const kind of ["game", "practice"] as const) {
      const phone = current(
        data({ ...game, plan: { ...game.plan, kind } }, book),
      );
      const plan = calendarPlan(phone, guild, target);
      expect(plan).toBe(phone.snapshot.plans.find((p) => p.kind === kind));
      expect(plan?.arrive).toBe(book.plan.start);
    }
  });

  it("never borrows another club, viewer, device session or team plan", () => {
    const phone = current();
    const { agenda, snapshot } = phone;
    expect(calendarPlan(phone, "other", target)).toBeUndefined();
    for (const patch of [
      { native: false },
      { failed: true },
      { unavailable: "Signed out" },
      { checkedAt: at - 1 },
      { agenda: { ...agenda, app: "gameday" as const } },
      { agenda: { ...agenda, entries: [] } },
      { agenda: data({ ...game, teamId: "any-other-team" }) },
      { snapshot: { ...snapshot, guild: "other" } },
      { snapshot: { ...snapshot, scope: "other" } },
      { snapshot: { ...snapshot, expires: at } },
    ])
      expect(
        calendarPlan({ ...phone, ...patch }, guild, target),
      ).toBeUndefined();
  });

  it("hides moved, missing, declined, cancelled and finished games", () => {
    for (const patch of [
      { gameId: "moved" },
      { startsAt: target.startsAt + 1 },
      { endsAt: target.endsAt + 1 },
    ]) {
      expect(
        calendarPlan(current(), guild, { ...target, ...patch }),
      ).toBeUndefined();
    }
    for (const entry of [
      { ...game, declined: true },
      { ...game, returnOnly: true },
      { ...game, plan: { ...game.plan, cancelled: true } },
      { ...game, plan: { ...game.plan, final: true } },
    ])
      expect(calendarPlan(current(data(entry)), guild, target)).toBeUndefined();
    expect(
      calendarPlan(current({ ...data(game), at: start }), guild, target),
    ).toBeUndefined();
  });

  it("requires my exact ice pick, rink, sheet and position", () => {
    const session: IceSession = {
      key: "session",
      rinkId: "snoking-renton",
      rinkName: "Sno-King Renton",
      kind: "drop-in",
      kindName: "Drop in",
      title: "Drop in",
      monday: "2027-01-11",
      startsAt: start / 1000,
      endsAt: end / 1000,
      surface: "Small Ice",
      name: null,
      group: null,
      spots: null,
      goingCount: 1,
      goingSkaters: 0,
      goingGoalies: 1,
      mine: true,
      as: "goalie",
      state: "open",
      canGo: true,
      goingAs: ["skater", "goalie"],
      defaultAs: "skater",
    };
    const ice: Commitment = {
      role: "goalie",
      plan: {
        ...game.plan,
        id: `ice-${deviceKey(session.rinkId, session.key)}`,
        kind: "ice",
        place: "Sno-King Renton · Small Ice",
      },
    };
    const phone = current(data(ice));
    const match = (patch: Partial<IceSession>) =>
      calendarPlan(phone, guild, { session: { ...session, ...patch } });
    expect(match({})?.id).toBe(ice.plan.id);
    for (const patch of [
      { key: "other" },
      { rinkId: "other" },
      { surface: "Large Ice" },
      { startsAt: session.startsAt + 1 },
      { mine: false },
      { as: "skater" as const },
      { state: "started" as const },
    ])
      expect(match(patch)).toBeUndefined();
  });

  it("opens guides for rinks while leaving personal blocks and ambiguous meetings alone", () => {
    expect(planGuide({ kind: "busy", place: "KCI" })).toBeUndefined();
    expect(
      planGuide({ kind: "event", place: "Kirkland Grill" }),
    ).toBeUndefined();
    expect(planGuide({ kind: "event", place: "Renton" })).toBeUndefined();
    expect(planGuide({ kind: "event", place: "KCI, Rink 2" })?.id).toBe(
      "iceplex",
    );
    expect(planGuide({ kind: "game", place: "Kirkland" })?.id).toBe("kirkland");
    expect(
      planGuide({
        kind: "ice",
        place: "Everett Community Ice Rink · Main Rink",
      })?.id,
    ).toBe("angel");
  });
});

describe("Personal trip times", () => {
  it("keeps training independent of calendar filters and removes stale team and guild keys", () => {
    const agenda = data();
    const row = {
      teamId: deviceKey(agenda.guild, "t1"),
      id: "t1",
      team: "Hawks",
      tier: "hone" as const,
    };
    agenda.training = [
      row,
      { ...row, id: "t2", teamId: deviceKey(agenda.guild, "t2") },
      { ...row, teamId: deviceKey("other", row.id) },
    ];
    const settings = { ...prefs, teamIds: [], kinds: [] };
    const phone = planned(agenda, settings);
    expect(phone.training).toEqual([row]);
    expect(phone.plans).toEqual([]);
    expect(phone.refresh).toEqual(refreshOptions(settings));
    expect(planned({ ...agenda, teams: [] }, settings)).not.toHaveProperty(
      "training",
    );
  });

  it("works back from the captain’s target for skaters and goalies without changing puck drop", () => {
    const skater = tripTimes(game, prefs.trip);
    expect(skater).toMatchObject({
      leave: start - 65 * minutes,
      arrive: start - 35 * minutes,
      dress: start - 15 * minutes,
      headHome: end + 25 * minutes,
      back: end + 50 * minutes,
    });
    expect(tripTimes({ ...game, role: "goalie" }, prefs.trip).leave).toBe(
      start - 80 * minutes,
    );
    expect(planned(data(game), prefs).plans[0]).toMatchObject({
      start,
      end,
      include: true,
      path: "/apps/player/games/game-id?guild=100000000000000001",
    });
    expect(tripTimes({ ...game, dressMinutes: 0 }, prefs.trip).dress).toBe(
      start,
    );
  });
  it("separates changing and parking after ice from the drive home", () => {
    const goalie = { ...game, role: "goalie" as const };
    const arrival = book.plan.start - 30 * minutes;
    const times = tripTimes(goalie, prefs.trip, arrival);
    expect(times).toMatchObject({
      arrive: arrival,
      headHome: end + 40 * minutes,
      back: end + 65 * minutes,
    });
    const practice = {
      ...goalie,
      plan: { ...game.plan, kind: "practice" as const },
    };
    expect(
      tripTimes(practice, { ...prefs.trip, goalie: 0, parking: 0 }),
    ).toMatchObject({ headHome: end, back: end + 25 * minutes });
    expect(
      tripTimes(practice, { ...prefs.trip, returning: 0 }),
    ).not.toHaveProperty("headHome");
    expect(tripTimes(book, prefs.trip)).not.toHaveProperty("headHome");
  });
  it("keeps only a confirmed game or practice until the return on a capable phone", () => {
    const snapshot = planned(data(game), prefs);
    const plan = snapshot.plans[0] as Plan;
    const phone = (...features: string[]) => ({
      supports: (name: string) => features.includes(name),
    });
    const old = phone("follow");
    const current = phone("follow", "gameDay");
    const follow = (at: number, device = current, p = plan) =>
      canFollow(p, { ...snapshot, at }, device, "iOS");
    expect(follow(start - 1, old)).toBe(true);
    expect(follow(start, old)).toBe(false);
    expect(follow(start)).toBe(true);
    expect(follow(end)).toBe(true);
    expect(follow(end + 50 * minutes - 1)).toBe(true);
    expect(follow(end + 50 * minutes)).toBe(false);
    expect(follow(end, current, { ...plan, back: undefined })).toBe(false);
    for (const back of [undefined, end]) {
      const finished = { ...plan, final: true, back };
      expect(follow(start, current, finished)).toBe(false);
      expect(
        upcoming({ ...snapshot, at: start, plans: [finished] }, true),
      ).toEqual([]);
    }
    expect(follow(end, current, { ...plan, kind: "practice" })).toBe(true);
    expect(follow(end, phone("gameDay"))).toBe(false);
    const past = { ...snapshot, at: end };
    expect(upcoming(past)).toEqual([]);
    expect(upcoming(past, true)).toEqual([plan]);
    for (const p of [
      { ...plan, kind: "ice" as const },
      { ...plan, cancelled: true },
      { ...plan, confirmed: false },
    ]) {
      expect(follow(start, current, p)).toBe(false);
      expect(upcoming({ ...past, plans: [p] }, true)).toEqual([]);
    }
    expect(canFollow(plan, { ...past, expires: end }, current, "Android")).toBe(
      false,
    );
    const early = { ...snapshot, at: start - 9 * 3600_000 };
    expect(canFollow(plan, early, current, "iOS")).toBe(false);
    expect(canFollow(plan, early, current, "Android")).toBe(true);
    expect(
      canFollow(plan, early, phone("follow", "scheduleFollow"), "iOS"),
    ).toBe(true);
    expect(
      canFollow(plan, { ...early, expires: start - 1 }, current, "Android"),
    ).toBe(false);
  });
  it("offers an upcoming game ahead of its drop-off and omits ended, cancelled and busy entries", () => {
    const snapshot = planned(data(book, game), { ...prefs, protect: true });
    const first = firstTrip(upcoming(snapshot));
    if (!first) throw new Error("Missing game");
    expect(first.id).toBe(game.plan.id);
    expect(first.arrive).toBe(book.plan.start);
    const edit = {
      ...prefs,
      protect: true,
      trip: { ...prefs.trip, parking: 15, returning: 38 },
    };
    const agenda = data(book, game);
    const preview = previewTrip(agenda, edit, first);
    expect(preview).toEqual(
      planned(agenda, edit).plans.find((p) => p.id === first.id),
    );
    expect(preview?.leave).toBe(book.plan.start - 40 * minutes);
    expect(preview?.back).toBe(end + 73 * minutes);
    expect(canEstimate(first, at)).toBe(true);
    expect(canEstimate(first, book.plan.start)).toBe(false);
    expect(canEstimate({ ...first, place: "" }, at)).toBe(false);
    expect(
      upcoming({
        ...snapshot,
        plans: [
          ...snapshot.plans,
          { ...first, cancelled: true },
          { ...first, end: at },
          { ...first, kind: "busy" },
        ],
      }).map((p) => p.id),
    ).toEqual([book.plan.id, game.plan.id]);
  });
  it("keeps personal travel, optional ice and sharpening off the team calendar, even after an upgrade", () => {
    const entry = {
      ...game,
      plan: {
        ...game.plan,
        captain: true,
        pack: start - 90 * minutes,
        leave: start - 60 * minutes,
        arrive: start - 35 * minutes,
        back: end + 60 * minutes,
        headHome: end + 15 * minutes,
        dress: start - 5 * minutes,
        reply: "old",
        duties: ["Pucks"],
        spot: "Right wing",
      },
    };
    const agenda: Agenda = {
      ...data(entry, book, {
        ...book,
        plan: { ...book.plan, id: "public", kind: "ice" },
      }),
      app: "gameday",
    };
    const legacy = {
      ...defaults("player"),
      drives: [{ id: "0".repeat(32), minutes: 52 }],
      protect: true,
    };
    const snapshot = planned(agenda, legacy);
    expect(snapshot.plans).toHaveLength(1);
    expect(snapshot.plans[0]).toMatchObject({
      captain: true,
      include: true,
      start,
      end,
      dress: start - 15 * minutes,
    });
    for (const key of [
      "pack",
      "leave",
      "arrive",
      "headHome",
      "back",
      "duties",
      "reply",
      "spot",
    ])
      expect(snapshot.plans[0]).not.toHaveProperty(key);
    expect(JSON.parse(snapshot.refresh ?? "")).toEqual({
      teamIds: null,
      kinds: ["game", "practice", "event"],
    });
    expect(planned(agenda, defaults("gameday")).refresh).toBe(snapshot.refresh);
    const prior = readPreferences(JSON.stringify(legacy), "gameday");
    expect(prior.drives).toEqual(legacy.drives);
    expect(planned(agenda, prior).plans).toEqual(snapshot.plans);
    expect(
      planned(
        { ...agenda, entries: [{ ...entry, dressMinutes: undefined }] },
        legacy,
      ).plans[0],
    ).not.toHaveProperty("dress");
    expect(
      planned(
        {
          ...agenda,
          entries: [{ ...entry, plan: { ...entry.plan, cancelled: true } }],
        },
        legacy,
      ).plans[0],
    ).not.toHaveProperty("dress");
    expect(
      planned(agenda, { ...legacy, kinds: ["event"] }).plans[0]?.include,
    ).toBe(false);
  });
  it("offers Follow team to a captain only on a capable client and still lets an older client stop", () => {
    const entry = {
      ...game,
      plan: { ...game.plan, captain: true, bench: ["Published line"] },
    };
    const agenda: Agenda = { ...data(entry), app: "gameday" };
    const snapshot = planned(agenda, defaults("gameday"));
    const plan = snapshot.plans[0] as Plan;
    const phone = {
      agenda,
      supports: (name: string) => name === "follow" || name === "gameDay",
    };
    expect(canFollow(plan, snapshot, phone, "iOS")).toBe(false);
    expect(
      canFollow(
        plan,
        snapshot,
        { ...phone, status: { ok: true, following: plan.id } },
        "iOS",
      ),
    ).toBe(true);
    const team = {
      ...phone,
      supports: (name: string) => name === "teamFollow" || phone.supports(name),
    };
    expect(canFollow(plan, snapshot, team, "iOS")).toBe(true);
    const noDrive = { ...plan, final: true, back: undefined };
    const wrap = { ...snapshot, at: end + 59 * minutes };
    expect(canFollow(noDrive, wrap, phone, "iOS")).toBe(false);
    expect(canFollow(noDrive, wrap, team, "iOS")).toBe(true);
    expect(
      canFollow({ ...noDrive, teamTask: "complete" }, wrap, team, "Android"),
    ).toBe(false);
    expect(
      canFollow(
        { ...plan, back: end + 90 * minutes },
        { ...wrap, at: end + 60 * minutes },
        team,
        "Android",
      ),
    ).toBe(false);
    const late = { ...snapshot, at: end + 10 * minutes };
    expect(canFollow({ ...plan, final: true }, late, phone, "Android")).toBe(
      false,
    );
    expect(canFollow({ ...plan, final: true }, late, team, "Android")).toBe(
      true,
    );
    expect(
      canFollow({ ...plan, captain: undefined }, snapshot, team, "iOS"),
    ).toBe(false);
    expect(
      canFollow(
        plan,
        snapshot,
        { ...phone, supports: (name) => name === "follow" },
        "Android",
      ),
    ).toBe(false);
    expect(
      planned({ ...agenda, teams: [{ id: "t2", name: "Bears" }] }, prefs).plans,
    ).toEqual([]);
    expect(
      planned({ ...agenda, entries: [{ ...entry, gameId: "other" }] }, prefs)
        .plans,
    ).toEqual([]);
    expect(planned(data(entry), prefs).plans).toEqual([]);
  });

  it("previews, replaces and clears one drive without changing a return trip or another rink", () => {
    const agenda = data(game, book);
    const original = firstTrip(upcoming(planned(agenda, prefs)));
    if (!original) throw new Error("Missing trip");
    const other = { ...original, place: "East" };
    const before = withDrive(prefs, other, { minutes: 40, at });
    const changed = withDrive(before, original, { minutes: 37 });
    const preview = planned(agenda, changed).plans.find(
      (p) => p.id === game.plan.id,
    );
    expect(preview?.leave).toBe(
      book.plan.start - (37 + prefs.trip.parking) * minutes,
    );
    expect(preview?.back).toBe(original.back);
    expect(savedDrive(before, original)).toBeUndefined();
    expect(savedDrive(changed, original)?.minutes).toBe(37);
    expect(savedDrive(changed, other)?.minutes).toBe(40);
    const revised = withDrive(changed, original, { minutes: 50, at });
    expect(revised.drives).toHaveLength(2);
    expect(withDrive(revised, original)).toEqual(before);
    expect(changed.trip).toEqual(prefs.trip);
    let recent = changed;
    for (let i = 0; i < 20; i++)
      recent = withDrive(
        recent,
        { ...original, id: `game-${i}` },
        { minutes: i + 1 },
      );
    expect(recent.drives).toHaveLength(16);
    expect(recent.drives?.map((d) => d.minutes)).toEqual(
      Array.from({ length: 16 }, (_, i) => 20 - i),
    );
  });
  it("uses a confirmed drive estimate only for the same arrival, start and rink", () => {
    const id = driveKey({
      ...game.plan,
      arrive: tripTimes(game, prefs.trip).arrive,
    });
    const selected = { ...prefs, drives: [{ id, minutes: 45, at }] };
    const wire = refreshOptions(selected);
    expect(wire).not.toContain(String(at));
    expect(wire).not.toContain(game.plan.place);
    const background = readPreferences(wire, "player");
    expect(refreshOptions(background)).toBe(wire);
    expect(planned(data(game), background).plans[0]?.leave).toBe(
      start - 85 * minutes,
    );
    expect(
      planned(data(game, book), background).plans.find((p) => p.kind === "game")
        ?.leave,
    ).toBe(start - 95 * minutes);
    expect(
      planned(
        data({ ...game, plan: { ...game.plan, place: "Other" } }),
        background,
      ).plans[0]?.leave,
    ).toBe(start - 65 * minutes);
    expect(
      planned(
        data({ ...game, plan: { ...game.plan, start: start + minutes } }),
        background,
      ).plans[0]?.leave,
    ).toBe(start - 64 * minutes);
  });
  it("uses only an earlier, booked, linked drop-off", () => {
    const leave = (b: Commitment) =>
      planned(data(game, b), prefs).plans.find((p) => p.id === game.plan.id)
        ?.leave;
    expect(leave(book)).toBe(start - 95 * minutes);
    expect(leave({ ...book, gameId: "other" })).toBe(start - 65 * minutes);
    expect(leave({ ...book, plan: { ...book.plan, cancelled: true } })).toBe(
      start - 65 * minutes,
    );
    expect(leave({ ...book, plan: { ...book.plan, confirmed: false } })).toBe(
      start - 65 * minutes,
    );
  });
  it("subtracts accepted activities, combines adjacent buffers and hides the destination in Busy entries", () => {
    const second: Commitment = {
      ...game,
      gameId: "other",
      plan: {
        ...game.plan,
        id: "game-other",
        start: end + 40 * minutes,
        end: end + 100 * minutes,
      },
    };
    const event: Commitment = {
      plan: {
        ...game.plan,
        id: "party",
        title: "Meal",
        kind: "event",
        start: end + 5 * minutes,
        end: end + 25 * minutes,
      },
    };
    const three = data(game, second, event);
    expect(busy(planned(three, prefs).plans)).toEqual([]);
    const blocks = busy(planned(three, { ...prefs, protect: true }).plans);
    expect(blocks.map((b) => [b.start, b.end])).toEqual([
      [start - 65 * minutes, start],
      [end, end + 5 * minutes],
      [end + 25 * minutes, end + 40 * minutes],
      [end + 100 * minutes, end + 150 * minutes],
    ]);
    for (const block of blocks)
      expect(block).toMatchObject({ title: "Busy", place: "", include: true });
    expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length);
    const kept = planned(
      data({ ...game, plan: { ...game.plan, cancelled: true } }, event),
      { ...prefs, protect: true },
    );
    expect(kept.plans.find((p) => p.id === "party")?.include).toBe(true);
  });
  it("keeps settings for different teams and distinguishes a filter from a cancellation", () => {
    const hidden = planned(data(game), {
      ...prefs,
      teamIds: ["other"],
      protect: true,
    });
    expect(hidden.plans).toHaveLength(1);
    expect(hidden.plans[0]).toMatchObject({ cancelled: false, include: false });
    expect(
      planned(
        data({ ...game, plan: { ...game.plan, confirmed: false } }),
        prefs,
      ).plans[0]?.include,
    ).toBe(false);
    expect(
      planned(data({ ...game, plan: { ...game.plan, confirmed: false } }), {
        ...prefs,
        confirmedOnly: false,
      }).plans[0]?.include,
    ).toBe(true);
    expect(planned(data({ ...game, declined: true }), prefs).plans).toEqual([]);
  });
  it("ignores the same game, connected booking and personal blocks when comparing commitments", () => {
    const agenda = data(game, book);
    const plans = planned(agenda, { ...prefs, protect: true }).plans;
    const plan = plans.find((p) => p.id === game.plan.id) as Plan;
    const proposed = checkRange(plan, agenda.entries);
    expect(clashes(proposed, plans)).toBe(false);
    const other = { ...plan, id: "other", leave: undefined, back: undefined };
    expect(clashes(proposed, [{ ...other, start: proposed.end }])).toBe(false);
    expect(
      clashes(proposed, [
        {
          ...other,
          start: proposed.start - 30 * minutes,
          end: proposed.start + 1,
        },
      ]),
    ).toBe(true);
    expect(clashes(proposed, [{ ...other, cancelled: true }])).toBe(false);
  });
  it("bounds stored inputs and keeps the club day in routes over midnight", () => {
    expect(readPreferences("{", "player")).toEqual(prefs);
    expect(
      readPreferences(
        JSON.stringify({ trip: { drive: -5, parking: 1.5, goalie: 40 } }),
        "player",
      ).trip,
    ).toMatchObject({ drive: 25, parking: 5, goalie: 40 });
    const event = { ...game, plan: { ...game.plan, kind: "event" as const } };
    expect(planned(data(event), prefs).plans[0]?.path).toContain(
      "day=2027-01-16",
    );
  });
});

describe("the trip a drive page names", () => {
  const trip = (id: string) => ({ id, confirmed: true }) as unknown as Plan;
  const ahead = [trip("tonight"), trip("next")];
  const timed = [ahead[0] as Plan];
  it("is never exchanged for another trip", () => {
    expect(namedPlan(ahead, timed, "next")).toEqual({
      lost: false,
      missed: true,
      plan: undefined,
    });
    expect(namedPlan(ahead, timed, "over")).toMatchObject({
      lost: true,
      plan: undefined,
    });
    expect(namedPlan(ahead, timed).plan?.id).toBe("tonight");
  });
});

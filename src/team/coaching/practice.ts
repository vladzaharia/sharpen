import { InputError } from "../../model";
import {
  fitsSession,
  selectSession,
  summaries,
  validSetup,
} from "../../training/summary";
import { contactLimits } from "../contact";
import { teamMembership } from "../league/matching";
import type {
  IcePlan,
  IceSetup,
  PracticeActor,
  PracticeChange,
  PracticeLog,
  PracticePerson,
  PracticeState,
  SharedSkate,
} from "./practice-api";

type Sql = Pick<SqlStorage, "exec">;
type StoredPlan = IceSetup & { participants: string[]; drills: number[] };
type Stored = {
  revision: number;
  favorites: number[];
  plan: StoredPlan | null;
  log: PracticeLog[];
};

export function initPractice(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_practice (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    owner TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
    staff INTEGER NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY(team_id,owner,staff)
  );
  CREATE TABLE IF NOT EXISTS hone_skates (
    id TEXT PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    owner TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
    owner_person TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    staff INTEGER NOT NULL, plan TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS hone_skates_team ON hone_skates(team_id,at);
  CREATE TABLE IF NOT EXISTS hone_skaters (
    skate TEXT NOT NULL REFERENCES hone_skates(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    PRIMARY KEY(skate,person_id)
  );
  CREATE INDEX IF NOT EXISTS hone_skaters_person ON hone_skaters(person_id,skate)`);
}

function check(
  ok: unknown,
  message = "Check the drills, time and players.",
): asserts ok {
  if (!ok) throw new InputError(message);
}
function known(i: number) {
  return Number.isInteger(i) && summaries[i] !== undefined;
}
function total(drills: number[]) {
  return drills.reduce((t, i) => {
    const drill = summaries[i];
    check(drill);
    return t + drill.minutes;
  }, 0);
}
function keys(a: PracticeActor) {
  return [a.teamId, a.userId, Number(a.staff)] as const;
}
function read(sql: Sql, a: PracticeActor): Stored {
  const row = sql
    .exec<{ data: string; revision: number }>(
      "SELECT data,revision FROM hone_practice WHERE team_id=? AND owner=? AND staff=?",
      ...keys(a),
    )
    .toArray()[0];
  return row
    ? {
        ...(JSON.parse(row.data) as Omit<Stored, "revision">),
        revision: row.revision,
      }
    : { revision: 0, favorites: [], plan: null, log: [] };
}

function available(sql: Sql, a: PracticeActor) {
  const blocked = contactLimits(sql, a.userId).people;
  const ids = teamMembership(sql, a.teamId)
    .map((m) => m.personId)
    .filter((id) => !blocked.has(id));
  const roster = sql
    .exec<{ id: string; name: string; number: string | null }>(
      "SELECT id,name,number FROM people WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name COLLATE NOCASE,id",
      JSON.stringify(ids),
    )
    .toArray()
    .map(
      ({ id, name, number }): PracticePerson => ({
        id,
        name,
        ...(number ? { number } : {}),
      }),
    );
  return new Map(roster.map((p) => [p.id, p]));
}
function hydrate(
  plan: StoredPlan,
  roster: Map<string, PracticePerson>,
): IcePlan {
  const players = plan.participants.map((id) => roster.get(id));
  // Don't shift the goalie assignment if the first person has gone away.
  return {
    ...plan,
    participants: players.every((p) => p !== undefined) ? players : [],
  };
}

function shared(
  sql: Sql,
  a: PracticeActor,
  roster: Map<string, PracticePerson>,
): SharedSkate[] {
  if (!a.personId || !roster.has(a.personId)) return [];
  const rows = sql
    .exec<{
      id: string;
      owner: string;
      owner_person: string;
      staff: number;
      at: number;
      plan: string;
    }>(
      `SELECT s.* FROM hone_skates s JOIN profiles p ON p.discord_id=s.owner AND p.person_id=s.owner_person
      WHERE s.team_id=?1 AND s.at>=?2 AND
      ((s.owner=?3 AND s.staff=?4) OR EXISTS (SELECT 1 FROM hone_skaters m WHERE m.skate=s.id AND m.person_id=?5))
      ORDER BY s.at DESC,s.id DESC LIMIT 50`,
      a.teamId,
      a.now - 30 * 86400,
      a.userId,
      Number(a.staff),
      a.personId,
    )
    .toArray();
  return rows.flatMap((row) => {
    const owner = roster.get(row.owner_person);
    const plan = hydrate(JSON.parse(row.plan) as StoredPlan, roster);
    if (!owner || plan.people !== plan.participants.length) return [];
    const mine = row.owner === a.userId && row.staff === Number(a.staff);
    return [{ ...plan, id: row.id, at: row.at, owner: owner.name, mine }];
  });
}

export function practiceState(sql: Sql, a: PracticeActor): PracticeState {
  const state = read(sql, a);
  const roster = available(sql, a);
  return {
    ...state,
    plan: state.plan ? hydrate(state.plan, roster) : null,
    roster: [...roster.values()],
    self: roster.get(a.personId ?? "") ?? null,
    shared: shared(sql, a, roster),
    priorities: a.priorities.filter(known),
  };
}

function count(people: number, goalie: boolean) {
  check(
    Number.isInteger(people) &&
      people >= 1 &&
      people <= 3 &&
      typeof goalie === "boolean",
  );
}
function setup(value: IceSetup): IceSetup {
  check(value && typeof value === "object");
  const { people, goalie, minutes, basics, small } = value;
  count(people, goalie);
  check(
    Number.isInteger(minutes) &&
      minutes >= 5 &&
      minutes <= 120 &&
      typeof basics === "boolean" &&
      typeof small === "boolean",
  );
  return { people, goalie, minutes, basics, small };
}
function list(items: number[]) {
  check(
    Array.isArray(items) &&
      items.length <= summaries.length &&
      items.every(known) &&
      new Set(items).size === items.length,
  );
  return items;
}
function session(
  sql: Sql,
  a: PracticeActor,
  change: Extract<PracticeChange, { op: "build" | "edit" }>,
  favorites: number[],
): StoredPlan {
  const details = setup(change.setup);
  const { people, minutes } = details;
  const ids = change.participants;
  const roster = available(sql, a);
  check(
    Array.isArray(ids) &&
      ids.length <= people &&
      new Set(ids).size === ids.length &&
      ids.every((id) => roster.has(id)),
    "Choose current teammates.",
  );
  const options = {
    ...details,
    group: people > 1,
    team: a.staff && a.priorities.length > 0,
    personal: !a.staff && a.priorities.length > 0,
  };
  const drills =
    change.op === "edit"
      ? list(change.drills)
      : selectSession({
          ...options,
          priority: [
            ...list(change.priority ?? []),
            ...a.priorities,
            ...favorites,
          ],
        });
  if (change.op === "build")
    check(drills.length, "No drills fit. Try more time or a different setup.");
  check(
    drills.every((i) => fitsSession(i, details)),
    "Choose drills for this group.",
  );
  check(
    total(drills) <= minutes - 4,
    "Leave four minutes for warm-up and resets.",
  );
  return { ...details, participants: ids, drills };
}

function share(sql: Sql, a: PracticeActor, plan: StoredPlan | null) {
  const roster = available(sql, a);
  check(
    plan?.drills.length &&
      plan.participants.length === plan.people &&
      plan.participants.every((id) => roster.has(id)) &&
      a.personId &&
      roster.has(a.personId),
    "Choose every player before sharing.",
  );
  check(
    (a.staff || plan.participants.includes(a.personId)) &&
      plan.participants.some((id) => id !== a.personId),
    "Choose a teammate to skate with.",
  );
  const group = JSON.stringify([a.personId, ...plan.participants]);
  check(
    !sql
      .exec(
        `SELECT 1 FROM person_blocks b JOIN profiles p ON b.owner=p.discord_id JOIN profiles r ON b.target=r.discord_id
    WHERE p.person_id IN (SELECT value FROM json_each(?1)) AND r.person_id IN (SELECT value FROM json_each(?1)) LIMIT 1`,
        group,
      )
      .toArray().length,
    "Choose another group.",
  );
  sql.exec(
    "DELETE FROM hone_skates WHERE team_id=? AND at<?",
    a.teamId,
    a.now - 30 * 86400,
  );
  const saved = JSON.stringify(plan);
  if (
    sql
      .exec(
        "SELECT 1 FROM hone_skates WHERE team_id=? AND owner=? AND staff=? AND plan=? AND owner_person=?",
        ...keys(a),
        saved,
        a.personId,
      )
      .toArray().length
  )
    return;
  check(
    sql
      .exec<{ n: number }>(
        "SELECT count(*) n FROM hone_skates WHERE team_id=? AND owner=? AND staff=?",
        ...keys(a),
      )
      .one().n < 10,
    "Stop sharing a plan first.",
  );
  const id = crypto.randomUUID();
  sql.exec(
    "INSERT INTO hone_skates(id,team_id,owner,staff,owner_person,plan,at) VALUES (?,?,?,?,?,?,?)",
    id,
    ...keys(a),
    a.personId,
    saved,
    a.now,
  );
  for (const player of plan.participants)
    sql.exec(
      "INSERT INTO hone_skaters(skate,person_id) VALUES (?,?)",
      id,
      player,
    );
}

/** Caller has authenticated the team role and opened a Workshop transaction. */
export function applyPractice(
  sql: Sql,
  a: PracticeActor,
  revision: unknown,
  input: unknown,
): PracticeState {
  const state = read(sql, a);
  check(
    revision === state.revision,
    "Your plan changed. Refresh and try again.",
  );
  check(input && typeof input === "object");
  const change = input as PracticeChange;
  switch (change.op) {
    case "favorite": {
      check(known(change.drill) && typeof change.save === "boolean");
      const rest = state.favorites.filter((i) => i !== change.drill);
      state.favorites = change.save ? [change.drill, ...rest] : rest;
      break;
    }
    case "build":
    case "edit":
      state.plan = session(sql, a, change, state.favorites);
      break;
    case "share":
      share(sql, a, state.plan);
      break;
    case "unshare":
      check(
        typeof change.id === "string" &&
          sql
            .exec(
              "DELETE FROM hone_skates WHERE team_id=? AND owner=? AND staff=? AND id=? RETURNING id",
              ...keys(a),
              change.id,
            )
            .toArray().length === 1,
        "Plan unavailable.",
      );
      break;
    case "copy": {
      const source = shared(sql, a, available(sql, a)).find(
        (s) => s.id === change.id,
      );
      check(source, "Plan unavailable.");
      state.plan = session(
        sql,
        a,
        {
          op: "edit",
          setup: source,
          participants: source.participants.map((p) => p.id),
          drills: source.drills,
        },
        [],
      );
      break;
    }
    case "complete": {
      const { people, goalie } = change;
      count(people, goalie);
      const drills = list(change.drills);
      const minutes = total(drills);
      check(
        minutes > 0 &&
          minutes <= 120 &&
          drills.every((i) => validSetup(i, people, goalie)),
      );
      state.log = [
        { id: crypto.randomUUID(), at: a.now, people, goalie, minutes, drills },
        ...state.log,
      ].slice(0, 100);
      break;
    }
    case "forget":
      check(
        state.log.some((entry) => entry.id === change.id),
        "Session unavailable.",
      );
      state.log = state.log.filter((entry) => entry.id !== change.id);
      break;
    default:
      throw new InputError("Choose a training action.");
  }
  const { favorites, plan, log } = state;
  sql.exec(
    `INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES (?,?,?,?,?)
    ON CONFLICT(team_id,owner,staff) DO UPDATE SET revision=excluded.revision,data=excluded.data`,
    ...keys(a),
    state.revision + 1,
    JSON.stringify({ favorites, plan, log }),
  );
  return practiceState(sql, a);
}

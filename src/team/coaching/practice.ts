import { LOG_NOTE_MAX } from "../../copy";
import { InputError } from "../../errors";
import { namesOf } from "../../people/facts";
import { sha256Hex } from "../../sha256";
import { recordWatchSets } from "../../training/away/actions";
import { currentSet, exercise } from "../../training/away/session";
import {
  fitsSession,
  selectSession,
  summaries,
  validSetup,
} from "../../training/summary";
import {
  healthWorkout,
  maxAgoSeconds,
  maxWorkoutSeconds,
} from "../../training/timing";
import { watchWindow } from "../../training/watch";
import { contactLimits } from "../contact";
import { teamMembership } from "../league/matching";
import { type PlayerKind, playerKind } from "../positions";
import { effectiveRank, type Rank } from "../ranks";
import { honeTier, lineupSettings } from "../smartmatch/method";
import { viewerFirst } from "../viewer-first";
import { startingSkills } from "./development";
import type {
  IcePlan,
  IceSetup,
  PracticeActor,
  PracticeChange,
  PracticeLog,
  PracticePerson,
  PracticeState,
  Remark,
  SharedSkate,
} from "./practice-api";
import { changeRiver, knownSteps } from "./rivers";
import { recordStrength } from "./strength";
import { type TeamNumber, teamNumbers } from "./team-numbers";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;
type Owner = Pick<PracticeActor, "teamId" | "userId" | "staff" | "personId">;
type StoredPlan = IceSetup & {
  participants: string[];
  drills: number[];
  shareId?: string;
  ran?: number;
  note?: string;
};
type Stored = {
  position?: PracticeState["position"];
  goals?: PracticeState["goals"];
  steps?: PracticeState["steps"];
  /** A focus that Done cleared, for "Not done". */
  left?: PracticeState["goals"];
  otherPlan?: StoredPlan | null;
  otherWorkout?: NonNullable<PracticeState["strength"]>["plan"];
  strength?: PracticeState["strength"];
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
function keys(a: Owner) {
  return [a.teamId, a.userId, Number(a.staff)] as const;
}
function read(sql: Sql, a: Owner): Stored {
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

/** How far the plan's run has come. */
export function notePassed(sql: Sql, a: Owner, drills: number) {
  sql.exec(
    "UPDATE hone_practice SET data=json_set(data,'$.plan.ran',?) WHERE team_id=? AND owner=? AND staff=? AND json_extract(data,'$.plan') IS NOT NULL",
    drills,
    ...keys(a),
  );
}

const noRoles = { captainRoleId: "", alternateRoleId: "" };
function permitted(rank: Rank | null, staff: boolean) {
  return staff ? rank === "captain" || rank === "alternate" : rank !== null;
}

function currentMember(sql: Sql, a: Owner): a is Owner & { personId: string } {
  return (
    !!a.personId &&
    sql
      .exec(
        `SELECT 1 FROM profiles p JOIN people x ON x.id=p.person_id
       JOIN teams t ON t.id=? LEFT JOIN members m ON m.id=p.discord_id
       WHERE p.discord_id=? AND p.person_id=? AND x.merged_into IS NULL
         AND t.archived_at IS NULL AND m.left_at IS NULL`,
        a.teamId,
        a.userId,
        a.personId,
      )
      .toArray().length > 0
  );
}

function eligible(sql: Sql, a: Omit<PracticeActor, "priorities">) {
  return (
    currentMember(sql, a) &&
    permitted(
      effectiveRank(sql, a.rankRoles ?? noRoles, a.personId, a.teamId, a.roles),
      a.staff,
    )
  );
}

/** Personal settings already have the member's authorized teams. Read just
 * the choice and its write revision, without building a film or workout view. */
export function coachingView(
  sql: Sql,
  teamId: string,
  userId: string,
  personId: string,
) {
  const owner = { teamId, userId, personId, staff: false };
  if (!currentMember(sql, owner)) return;
  const saved = sql
    .exec<{ position: PlayerKind | null; revision: number }>(
      `SELECT json_extract(data,'$.position') AS position, revision
       FROM hone_practice WHERE team_id=? AND owner=? AND staff=?`,
      ...keys(owner),
    )
    .toArray()[0];
  return {
    position: saved?.position ?? playerKind(sql, personId, teamId) ?? "skater",
    revision: saved?.revision ?? 0,
  };
}

// Older Rally clients saved personal sessions beside the group plan.
// Stride needs both the player's account and a current coaching seat.
function rallyArchive(sql: Sql, a: CoachingActor) {
  if (a.staff || a.admin || a.review || a.readOnly) return;
  const owner = { ...a, staff: true };
  if (!eligible(sql, owner)) return;
  const { options, honePlusEnabled } = lineupSettings(sql, a.teamId);
  if (!options.honeEnabled) return;
  return { owner, plus: honePlusEnabled };
}

export function rallyHistory(
  sql: Sql,
  a: CoachingActor,
): PracticeState["rallyHistory"] {
  const archive = rallyArchive(sql, a);
  if (!archive) return;
  const { revision, log: ice, strength } = read(sql, archive.owner);
  const away = archive.plus ? strength?.log : undefined;
  if (!ice?.length && !away?.length) return;
  return {
    revision,
    ...(ice?.length && { ice }),
    ...(away?.length && { away }),
  };
}

/** Authorize even replays. Check both records and remove only the selected
 * entry inside the Workshop mutation, leaving the current plan untouched. */
export function prepareRallyRemoval(
  sql: Sql,
  a: CoachingActor,
  revision: unknown,
  target: Extract<PracticeChange, { op: "forget-rally" }>,
) {
  const archive = rallyArchive(sql, a);
  const ice = target.kind === "ice";
  check(
    archive &&
      (ice || (target.kind === "away" && archive.plus)) &&
      typeof target.id === "string" &&
      target.id,
    "Session unavailable.",
  );
  return () => {
    const saved = read(sql, archive.owner);
    check(
      revision === read(sql, a).revision && target.revision === saved.revision,
      "Your training log changed. Open it again.",
    );
    const items = ice ? saved.log : saved.strength?.log;
    const index = items?.findIndex((item) => item.id === target.id) ?? -1;
    check(index >= 0, "Session unavailable.");
    const path = ice ? "$.log" : "$.strength.log";
    sql.exec(
      `UPDATE hone_practice SET revision=revision+1, data=json_remove(data,?)
       WHERE team_id=? AND owner=? AND staff=?`,
      `${path}[${index}]`,
      ...keys(archive.owner),
    );
  };
}

/** The phone has already resolved the actor’s live rank. Never load other
 * members, shared sessions or coaching evidence to refresh a widget. */
export function ownTraining(sql: Sql, a: Owner, rank: Rank | null) {
  if (!permitted(rank, a.staff) || !currentMember(sql, a)) return;
  const tier = honeTier(lineupSettings(sql, a.teamId)).hone ?? "hone";
  const { plan, favorites, strength } = read(sql, a);
  const ice =
    plan?.drills.length && plan.drills.every(known)
      ? {
          minutes: plan.minutes,
          people: plan.people,
          goalie: plan.goalie,
          drills: plan.drills,
        }
      : undefined;
  return {
    tier,
    ice,
    favorite: favorites.find(known),
    active: !a.staff && tier === "plus" ? currentSet(strength) : undefined,
  } as const;
}

/** The players of the team that this member may choose, for every list and every check of a choice. */
export function available(
  sql: Sql,
  a: Pick<PracticeActor, "teamId" | "userId" | "personId">,
  numberFor?: TeamNumber,
) {
  const blocked = contactLimits(sql, a.userId).people;
  const ids = teamMembership(sql, a.teamId)
    .map((m) => m.personId)
    .filter((id) => !blocked.has(id));
  // A live team role can be newer than the last member sync.
  if (a.personId && !ids.includes(a.personId)) ids.push(a.personId);
  const called = namesOf(sql, ids);
  const roster = sql
    .exec<{ id: string; number: string | null }>(
      `SELECT x.id,x.number FROM people x
       LEFT JOIN profiles p ON p.person_id=x.id LEFT JOIN members m ON m.id=p.discord_id
       WHERE x.id IN (SELECT value FROM json_each(?)) AND m.left_at IS NULL
       ORDER BY x.id`,
      JSON.stringify(ids),
    )
    .toArray()
    .map(({ id, number: fallback }): PracticePerson => {
      const name = called.get(id) ?? "Player";
      // Membership checks on writes need only the ids.
      const number = numberFor?.(id, fallback);
      return { id, name, ...(number ? { number } : {}) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return new Map(roster.map((p) => [p.id, p]));
}
function hydrate(
  plan: StoredPlan,
  roster: Map<string, PracticePerson>,
): IcePlan {
  const players = plan.participants.map((id) =>
    id ? roster.get(id) : { id, name: "Someone who left" },
  );
  // Don't shift the goalie assignment if the first person has gone away.
  return {
    ...plan,
    participants: players.every((p) => p !== undefined) ? players : [],
  };
}

/** Check every pair, including a non-skating coach. Bind a snapshot to the
 * exact links at confirmation, including any then-unlinked roster entries. */
function audience(sql: Sql, owner: string, participants: string[]) {
  const group = JSON.stringify([owner, ...participants]);
  const accounts = sql
    .exec<{ account: string | null; blocked: number }>(
      `SELECT p.discord_id account, EXISTS (
       SELECT 1 FROM person_blocks b JOIN profiles r ON r.discord_id=b.target
       WHERE b.owner=p.discord_id AND r.person_id IN (SELECT value FROM json_each(?1))
     ) blocked
     FROM json_each(?1) j LEFT JOIN profiles p ON p.person_id=j.value ORDER BY j.key`,
      group,
    )
    .toArray();
  if (accounts.some((r) => r.blocked)) return null;
  return sha256Hex(
    new TextEncoder().encode(JSON.stringify(accounts.map((r) => r.account))),
  );
}

function expireConfirmation(
  sql: Sql,
  team: string,
  owner: string,
  staff: number,
) {
  sql.exec(
    "UPDATE hone_practice SET revision=revision+1 WHERE team_id=? AND owner=? AND staff=?",
    team,
    owner,
    staff,
  );
}

type Skate = {
  id: string;
  team_id: string;
  owner: string;
  owner_person: string;
  staff: number;
  at: number;
  plan: string;
};

// Keep only the owner's revocation receipt until the usual expiration sweep.
// A later unblock or promotion cannot restore the plan or its recipients.
function withdraw(
  sql: Sql,
  row: Pick<Skate, "id" | "team_id" | "owner" | "staff">,
) {
  sql.exec("UPDATE hone_skates SET plan='null' WHERE id=?", row.id);
  sql.exec("DELETE FROM hone_skaters WHERE skate=?", row.id);
  expireConfirmation(sql, row.team_id, row.owner, row.staff);
}

/** Run in the block transaction. Blocks span teams and the owner need not be skating. */
export function withdrawBlockedSkates(sql: Sql, first: string, second: string) {
  if (
    sql
      .exec<{ n: number }>(
        `SELECT count(*) n FROM sqlite_master WHERE type='table'
     AND name IN ('hone_practice','hone_skates','hone_skaters')`,
      )
      .one().n !== 3
  )
    return;
  const affected = sql
    .exec<Pick<Skate, "id" | "team_id" | "owner" | "staff">>(
      `SELECT DISTINCT s.id,s.team_id,s.owner,s.staff
     FROM hone_skaters m JOIN hone_skates s ON m.skate=s.id
     WHERE m.person_id IN (?1,?2)
       AND (s.owner_person=?1 OR s.id IN (SELECT skate FROM hone_skaters WHERE person_id=?1))
       AND (s.owner_person=?2 OR s.id IN (SELECT skate FROM hone_skaters WHERE person_id=?2))`,
      first,
      second,
    )
    .toArray();
  for (const row of affected) withdraw(sql, row);
}

/** The first place is the goalie's, so without that player nobody else may move into it. */
const withoutPlayers = (
  participants: string[],
  ids: readonly string[],
  goalie: boolean,
) =>
  goalie && ids.includes(participants[0] ?? "-")
    ? []
    : participants.filter((id) => !ids.includes(id));

/** Takes forgotten players out of every plan. What they shared goes; in a teammate's share their place stays, unnamed. */
export function leaveSkates(sql: Sql, ids: readonly string[]) {
  const people = JSON.stringify(ids);
  const theirs = "IN (SELECT value FROM json_each(?1))";
  sql.exec(`DELETE FROM hone_skates WHERE owner_person ${theirs}`, people);
  sql.exec(`DELETE FROM hone_skaters WHERE person_id ${theirs}`, people);
  for (const { id, owner_person, plan } of sql
    .exec<Skate>(
      `SELECT * FROM hone_skates WHERE EXISTS (
        SELECT 1 FROM json_each(plan,'$.participants') WHERE value ${theirs})`,
      people,
    )
    .toArray()) {
    const saved = JSON.parse(plan) as StoredPlan & { binding: string };
    const participants = saved.participants.map((p) =>
      ids.includes(p) ? "" : p,
    );
    // A share that no longer stood does not stand again.
    const binding =
      saved.binding === audience(sql, owner_person, saved.participants)
        ? (audience(sql, owner_person, participants) ?? "")
        : "";
    sql.exec(
      "UPDATE hone_skates SET plan=? WHERE id=?",
      JSON.stringify({ ...saved, participants, binding }),
      id,
    );
  }
  for (const key of ["plan", "otherPlan"] as const)
    for (const row of sql
      .exec<{ team_id: string; owner: string; staff: number; data: string }>(
        `SELECT team_id,owner,staff,data FROM hone_practice WHERE EXISTS (
          SELECT 1 FROM json_each(data,'$.${key}.participants') WHERE value ${theirs})`,
        people,
      )
      .toArray()) {
      const { participants, goalie } = (JSON.parse(row.data) as Stored)[
        key
      ] as StoredPlan;
      sql.exec(
        `UPDATE hone_practice SET revision=revision+1,data=json_set(data,'$.${key}.participants',json(?4))
          WHERE team_id=?1 AND owner=?2 AND staff=?3`,
        row.team_id,
        row.owner,
        row.staff,
        JSON.stringify(withoutPlayers(participants, ids, goalie)),
      );
    }
}

function shared(
  sql: Sql,
  a: PracticeActor,
  roster: Map<string, PracticePerson>,
  requested?: string,
): SharedSkate[] {
  const person = a.personId;
  if (!person || !roster.has(person)) return [];
  const rows = sql
    .exec<Skate>(
      `SELECT s.* FROM hone_skates s
      WHERE s.team_id=?1 AND s.at>=?2 AND s.plan<>'null' AND
      (s.owner=?3 OR EXISTS (SELECT 1 FROM hone_skaters m WHERE m.skate=s.id AND m.person_id=?4))
      AND (?5 IS NULL OR s.id=?5)
      ORDER BY s.at DESC,s.id DESC LIMIT 50`,
      a.teamId,
      a.now - 30 * 86400,
      a.userId,
      person,
      requested ?? null,
    )
    .toArray();
  const ranks = new Map<string, Rank | null>();
  return rows.flatMap((row) => {
    const owner = roster.get(row.owner_person);
    const mine = row.owner === a.userId;
    const { binding, ...saved } = JSON.parse(row.plan) as StoredPlan & {
      binding: string;
    };
    const plan = hydrate(saved, roster);
    if (row.staff && !ranks.has(row.owner_person))
      ranks.set(
        row.owner_person,
        effectiveRank(
          sql,
          a.rankRoles ?? noRoles,
          row.owner_person,
          a.teamId,
          mine ? a.roles : undefined,
        ),
      );
    if (
      !owner ||
      !binding ||
      plan.people !== plan.participants.length ||
      (row.staff && !permitted(ranks.get(row.owner_person) ?? null, true)) ||
      binding !== audience(sql, row.owner_person, saved.participants)
    ) {
      if (!a.readOnly) withdraw(sql, row);
      return [];
    }
    if (!mine && !saved.participants.includes(person)) return [];
    return [{ ...plan, id: row.id, at: row.at, owner: owner.name, mine }];
  });
}

export function practiceState(
  sql: Sql,
  a: PracticeActor,
  numberFor?: TeamNumber,
): PracticeState {
  if (!eligible(sql, a))
    return {
      revision: 0,
      favorites: [],
      plan: null,
      log: [],
      roster: [],
      self: null,
      shared: [],
      priorities: [],
    };
  const roster = available(sql, a, numberFor ?? teamNumbers(sql, a.teamId));
  const sessions = shared(sql, a, roster);
  const { revision, favorites, plan, log, strength, position, goals, steps } =
    read(sql, a);
  const personal = !a.staff && lineupSettings(sql, a.teamId).honePlusEnabled;
  const usual = personal && a.personId && playerKind(sql, a.personId, a.teamId);
  return {
    revision,
    favorites,
    plan: plan ? hydrate(plan, roster) : null,
    log: a.staff ? [] : log,
    ...(personal && strength && { strength }),
    ...(personal && position && { position }),
    ...(personal && goals && { goals }),
    ...(personal && steps && { steps: knownSteps(steps) }),
    ...(usual && { usual }),
    roster: viewerFirst([...roster.values()], (p) => p.id === a.personId),
    self: roster.get(a.personId ?? "") ?? null,
    shared: sessions,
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
  const { people, goalie, minutes, basics, small, on } = value;
  count(people, goalie);
  check(
    Number.isInteger(minutes) &&
      minutes >= 5 &&
      minutes <= 120 &&
      typeof basics === "boolean" &&
      typeof small === "boolean" &&
      (on === undefined || (Number.isSafeInteger(on) && on >= 0)),
  );
  return {
    people,
    goalie,
    minutes,
    basics,
    small,
    ...(on !== undefined && { on }),
  };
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

/** The people who may read a share. */
function setSkaters(sql: Sql, skate: string, people: readonly string[]) {
  sql.exec("DELETE FROM hone_skaters WHERE skate=?", skate);
  for (const person of people)
    sql.exec(
      "INSERT INTO hone_skaters(skate,person_id) VALUES (?,?)",
      skate,
      person,
    );
}

/** Shares the plan and answers with the share it now stands for. */
function share(
  sql: Sql,
  a: PracticeActor,
  plan: StoredPlan | null,
  note?: string,
) {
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
  const binding = audience(sql, a.personId, plan.participants);
  check(binding, "Choose another group.");
  sql.exec(
    "DELETE FROM hone_skates WHERE team_id=? AND at<?",
    a.teamId,
    a.now - 30 * 86400,
  );
  // The writer's own note is left out: nobody else reads it.
  const { shareId: before, note: _own, ...kept } = plan;
  const saved = JSON.stringify({
    ...kept,
    ran: undefined,
    binding,
    ...(note && { note }),
  });
  const same = sql
    .exec<{ id: string }>(
      "SELECT id FROM hone_skates WHERE team_id=? AND owner=? AND staff=? AND plan=? AND owner_person=?",
      ...keys(a),
      saved,
      a.personId,
    )
    .toArray()[0];
  if (same) {
    if (before && before !== same.id)
      sql.exec(
        "DELETE FROM hone_skates WHERE team_id=? AND owner=? AND staff=? AND id=?",
        ...keys(a),
        before,
      );
    setSkaters(sql, same.id, plan.participants);
    return same.id;
  }
  // A changed plan takes the place of its own share, under the same id.
  const [replaced] = before
    ? sql
        .exec<{ id: string }>(
          "UPDATE hone_skates SET plan=?,owner_person=?,at=? WHERE team_id=? AND owner=? AND staff=? AND id=? AND plan<>'null' RETURNING id",
          saved,
          a.personId,
          a.now,
          ...keys(a),
          before,
        )
        .toArray()
    : [];
  if (replaced) {
    // Who may read it changes with the plan.
    setSkaters(sql, replaced.id, plan.participants);
    return replaced.id;
  }
  // The same drills for the same day change the copy already shared.
  const old = sql
    .exec<{ id: string }>(
      "SELECT id FROM hone_skates WHERE team_id=? AND owner=? AND staff=? AND owner_person=? AND plan<>'null' AND json_extract(plan,'$.drills')=? AND json_extract(plan,'$.on') IS ?",
      ...keys(a),
      a.personId,
      JSON.stringify(plan.drills),
      plan.on ?? null,
    )
    .toArray()[0];
  if (old) {
    sql.exec(
      "UPDATE hone_skates SET plan=?,at=? WHERE id=?",
      saved,
      a.now,
      old.id,
    );
    setSkaters(sql, old.id, plan.participants);
    return old.id;
  }
  check(
    sql
      .exec<{ n: number }>(
        "SELECT count(*) n FROM hone_skates WHERE team_id=? AND owner=? AND staff=? AND plan<>'null'",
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
  setSkaters(sql, id, plan.participants);
  return id;
}

const groupActions = new Set<PracticeChange["op"]>([
  "favorite",
  "build",
  "edit",
  "share",
  "unshare",
  "copy",
  "note",
]);

/** What the person said about a session, checked and without empty values. */
function remark({ feel, note }: Remark) {
  check(
    feel === undefined || feel === 1 || feel === 2 || feel === 3,
    "Choose how it went.",
  );
  check(
    note === undefined ||
      (typeof note === "string" && note.length <= LOG_NOTE_MAX),
    `Keep the note under ${LOG_NOTE_MAX} characters.`,
  );
  const said = note?.trim();
  return { ...(feel && { feel }), ...(said && { note: said }) };
}

/** Also check before replaying any previously accepted mutation receipt. */
export function checkPracticeScope(staff: boolean, input: unknown) {
  check(input && typeof input === "object");
  const change = input as PracticeChange;
  check(
    !staff || groupActions.has(change.op),
    "Use Stride for personal training.",
  );
  return change;
}

/** Caller has authenticated the team role and opened a Workshop transaction. */
export function applyPractice(
  sql: Sql,
  a: PracticeActor,
  revision: unknown,
  input: unknown,
): PracticeState {
  check(!a.readOnly && eligible(sql, a), "Team unavailable.");
  const change = checkPracticeScope(a.staff, input);
  // Edit the full stored row. A redacted team view would overwrite old
  // personal logs and routines the next time a coach saves the ice plan.
  const state = read(sql, a);
  check(
    revision === state.revision,
    "Your plan changed. Refresh and try again.",
  );
  switch (change.op) {
    case "goal":
    case "step":
    case "start":
    case "position": {
      const { position } = change;
      check(
        !a.staff &&
          lineupSettings(sql, a.teamId).honePlusEnabled &&
          (position === "skater" || position === "goalie"),
        "Training view unavailable.",
      );
      if (change.op !== "position") {
        const legacy = startingSkills(position).map((o) => o.skill.id);
        Object.assign(state, changeRiver(state, change, a.now, legacy));
        break;
      }
      // Keep the two plans independently. A workout that is already running,
      // personal logs, favorites and shared sessions stay with their owner.
      // Earlier saves have no preference. A keeper can already have a
      // goalie workout and a skater learn-to-play plan, or the reverse.
      const ice = state.position ?? (state.plan?.goalie ? "goalie" : "skater");
      const roles = new Set(
        state.strength?.plan?.map((id) => exercise(id)?.role),
      );
      const away =
        state.position ??
        (roles.size === 1
          ? roles.values().next().value
          : (a.personId && playerKind(sql, a.personId, a.teamId)) || ice);
      if (ice !== position)
        [state.plan, state.otherPlan] = [state.otherPlan ?? null, state.plan];
      if (state.strength && away !== position)
        [state.strength.plan, state.otherWorkout] = [
          state.otherWorkout,
          state.strength.plan,
        ];
      state.position = position;
      break;
    }
    case "watch": {
      const result = change.result;
      check(
        result &&
          typeof result.id === "string" &&
          result.recipe &&
          Number.isInteger(result.done) &&
          result.done > 0 &&
          Array.isArray(result.pauses) &&
          result.pauses.length <= 200 &&
          result.pauses.every((p) => Array.isArray(p) && p.length === 2) &&
          result.at >= a.now - watchWindow &&
          result.at <= a.now + 300 &&
          healthWorkout(result.recipe.kind, result),
        "Check the watch workout.",
      );
      const { recipe, started, at, pauses, done } = result;
      if (recipe.kind === "strength") {
        check(
          lineupSettings(sql, a.teamId).honePlusEnabled,
          "Workout unavailable.",
        );
        check(
          Array.isArray(recipe.lines) &&
            recipe.lines.every((l) => l && !Object.hasOwn(l, "note")),
        );
        state.strength = recordWatchSets(
          state.strength ?? { saved: [], log: [] },
          recipe,
          done,
          { started, at, pauses },
        );
        break;
      }
      check(
        recipe.kind === "hockey" &&
          Array.isArray(recipe.drills) &&
          Array.isArray(recipe.counts) &&
          recipe.drills.length <= 25 &&
          recipe.counts.length === recipe.drills.length &&
          done <= recipe.drills.length,
      );
      const drills = recipe.drills.slice(0, done);
      const counts = recipe.counts.slice(0, done);
      const goalie = recipe.goalie;
      const people = counts[0];
      check(people);
      const variants = new Set<string>();
      for (const [index, i] of drills.entries()) {
        const size = counts[index];
        check(size);
        count(size, goalie);
        check(known(i) && validSetup(i, size, goalie));
        variants.add(`${i}.${size}`);
      }
      const minutes = total(drills);
      check(minutes > 0 && minutes <= 120 && variants.size === drills.length);
      state.log = [
        {
          id: crypto.randomUUID(),
          at,
          started,
          pauses,
          people,
          goalie,
          minutes,
          drills,
          ...(counts.some((n) => n !== people) && { counts }),
        },
        ...state.log,
      ]
        .sort((a, b) => b.at - a.at)
        .slice(0, 100);
      break;
    }
    case "workout":
    case "strength":
      check(
        lineupSettings(sql, a.teamId).honePlusEnabled,
        "Workout unavailable.",
      );
      state.strength = recordStrength(state.strength, change, a.now);
      break;
    case "favorite": {
      check(known(change.drill) && typeof change.save === "boolean");
      const rest = state.favorites.filter((i) => i !== change.drill);
      state.favorites = change.save ? [change.drill, ...rest] : rest;
      break;
    }
    case "build":
    case "edit": {
      // A changed plan keeps its share; a newly built one has none. The
      // writer's note stays with either.
      const note = state.plan?.note;
      const shareId = change.op === "edit" ? state.plan?.shareId : undefined;
      state.plan = {
        ...session(sql, a, change, state.favorites),
        ...(shareId && { shareId }),
        ...(note && { note }),
      };
      break;
    }
    case "share": {
      const { participants, note } = change;
      check(
        note === undefined || (typeof note === "string" && note.length <= 200),
      );
      // Naming the players and sharing are one change.
      if (participants && state.plan) {
        const { shareId, note: kept } = state.plan;
        state.plan = {
          ...session(
            sql,
            a,
            {
              op: "edit",
              setup: state.plan,
              participants,
              drills: state.plan.drills,
            },
            state.favorites,
          ),
          ...(shareId && { shareId }),
          ...(kept && { note: kept }),
        };
      }
      const shareId = share(sql, a, state.plan, note);
      if (state.plan) state.plan.shareId = shareId;
      break;
    }
    case "note": {
      const { note } = change;
      check(typeof note === "string" && note.length <= LOG_NOTE_MAX);
      check(state.plan, "Plan unavailable.");
      const text = note.trim();
      if (text) state.plan.note = text;
      else delete state.plan.note;
      break;
    }
    case "unshare": {
      check(typeof change.id === "string", "Plan unavailable.");
      const removed = sql
        .exec<{ staff: number }>(
          "DELETE FROM hone_skates WHERE team_id=? AND owner=? AND id=? RETURNING staff",
          a.teamId,
          a.userId,
          change.id,
        )
        .toArray()[0];
      check(removed, "Plan unavailable.");
      if (state.plan?.shareId === change.id) delete state.plan.shareId;
      if (removed.staff !== Number(a.staff))
        expireConfirmation(sql, a.teamId, a.userId, removed.staff);
      break;
    }
    case "copy": {
      check(typeof change.id === "string", "Plan unavailable.");
      const source = shared(sql, a, available(sql, a), change.id)[0];
      check(source, "Plan unavailable.");
      const own = state.plan?.note;
      state.plan = session(
        sql,
        a,
        {
          op: "edit",
          setup: source,
          participants: withoutPlayers(
            source.participants.map((p) => p.id),
            [""],
            source.goalie,
          ),
          drills: source.drills,
        },
        [],
      );
      if (own) state.plan.note = own;
      break;
    }
    case "complete": {
      const { people, goalie } = change;
      count(people, goalie);
      const drills = list(change.drills);
      const { elapsed } = change;
      check(
        elapsed === undefined ||
          (Number.isSafeInteger(elapsed) &&
            elapsed > 0 &&
            elapsed <= maxWorkoutSeconds),
      );
      // With no drill finished, the length is what has passed since the start.
      const minutes = drills.length
        ? total(drills)
        : Math.min(120, Math.floor((elapsed ?? 0) / 60));
      check(
        minutes > 0 &&
          minutes <= 120 &&
          drills.every((i) => validSetup(i, people, goalie)),
      );
      const { ago = 0 } = change;
      check(Number.isSafeInteger(ago) && ago >= 0 && ago <= maxAgoSeconds);
      const at = a.now - ago;
      state.log = [
        {
          ...remark(change),
          id: crypto.randomUUID(),
          at,
          people,
          goalie,
          minutes,
          drills,
          ...(elapsed !== undefined && { started: at - elapsed }),
        },
        ...state.log,
      ].slice(0, 100);
      if (state.plan) delete state.plan.ran;
      break;
    }
    case "remark": {
      const index = state.log.findIndex((entry) => entry.id === change.id);
      const entry = state.log[index];
      check(entry, "Session unavailable.");
      const { feel: _feel, note: _note, ...rest } = entry;
      state.log = state.log.with(index, { ...rest, ...remark(change) });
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
  const {
    favorites,
    plan,
    log,
    strength,
    position,
    goals,
    steps,
    left,
    otherPlan,
    otherWorkout,
  } = state;
  sql.exec(
    `INSERT INTO hone_practice(team_id,owner,staff,revision,data) VALUES (?,?,?,?,?)
    ON CONFLICT(team_id,owner,staff) DO UPDATE SET revision=excluded.revision,data=excluded.data`,
    ...keys(a),
    state.revision + 1,
    JSON.stringify({
      favorites,
      plan,
      log,
      strength,
      position,
      goals,
      steps,
      left,
      otherPlan,
      otherWorkout,
    }),
  );
  return practiceState(sql, a);
}

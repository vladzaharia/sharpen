import { InputError } from "../../errors";
import { exerciseIds } from "../../training/away/catalog";
import { loggedSheet } from "../../training/away/session";
import { lineupSettings } from "../smartmatch/method";
import type { Recall } from "./evidence";
import { canShareFocus } from "./focus-cues";
import { decisions, groupOptions, opportunities } from "./learning-options";
import type {
  Focus,
  Learning,
  LearningSample,
  Opportunity,
} from "./learning-types";
import { trainingPosition } from "./practice-reads";
import { digest, studyBooks } from "./study-library";
import { isMetric } from "./topics";
import type { CoachingActor, HoneData, HoneGame } from "./view";

type Sql = Pick<SqlStorage, "exec">;
type Stored = { revision: number; selection: string | null; at: number };
type Scope = { player: string } | { game: HoneGame };

const binding = (scope: Scope) => {
  if ("player" in scope) return digest(["private", scope.player]);
  const g = scope.game;
  return digest([
    "team",
    g.id,
    g.kind,
    g.opponent,
    g.title,
    g.startsAt,
    g.endsAt,
  ]);
};

// The only durable state is a reference and the generation it was picked
// from. Resolve counts, film access, practice and membership again on read.
function signature(sample: LearningSample) {
  return digest([
    sample.game,
    sample.startsAt,
    sample.title,
    sample.session,
    sample.count,
    sample.fact,
  ]);
}
function key(scope: Scope, card: Opportunity) {
  return digest([binding(scope), card.id, card.role, card.lesson.ice]);
}
function loadTeam(sql: Sql, team: string, game: HoneGame | null) {
  if (game)
    return sql
      .exec<Stored>(
        "SELECT revision,selection,at FROM hone_game_focus WHERE team_id=? AND game_id=?",
        team,
        game.id,
      )
      .toArray()[0];
}

type Choice = Pick<Stored, "selection" | "at">;
type Choices = Partial<Record<Opportunity["role"], Choice>>;
function personalChoices(sql: Sql, a: CoachingActor) {
  const row =
    !a.staff && a.personId
      ? sql
          .exec<Stored>(
            "SELECT revision,selection,at FROM hone_focus WHERE team_id=? AND owner=?",
            a.teamId,
            a.userId,
          )
          .toArray()[0]
      : undefined;
  const roles: Choices | undefined = row?.selection
    ? JSON.parse(row.selection).roles
    : undefined;
  return { row, roles };
}

// Keep legacy single choices intact on read. When a second position is
// selected, recover the old role from its signed card or decision key.
function remember(
  sql: Sql,
  a: CoachingActor,
  data: HoneData,
  scope: Scope,
  item: Opportunity | undefined,
  selection: string | null,
) {
  const { row, roles } = personalChoices(sql, a);
  const choices: Choices = roles ?? {};
  if (row?.selection && !roles) {
    const old = JSON.parse(row.selection) as {
      choice: string;
      decision?: { goalie: boolean };
    };
    const role =
      data.learning?.cards.find((c) => key(scope, c) === old.choice)?.role ??
      (old.decision?.goalie ? "goalie" : "skater");
    choices[role] = { selection: row.selection, at: row.at };
  }
  const position =
    item?.role ??
    data.learning?.cards.find((c) => c.id === data.learning?.personal?.id)
      ?.role ??
    trainingPosition(data, false);
  if (selection) choices[position] = { selection, at: a.now };
  else delete choices[position];
  return choices.skater || choices.goalie
    ? JSON.stringify({ roles: choices })
    : null;
}

function selected(
  cards: Opportunity[],
  scope: Scope | undefined,
  stored?: Stored,
) {
  if (!scope || !stored?.selection) return;
  const saved = JSON.parse(stored.selection) as {
    choice: string;
    anchor: string;
  };
  for (const card of cards) {
    if (key(scope, card) !== saved.choice) continue;
    if ("game" in scope && !canShareFocus(scope.game, card)) return;
    const baseline = card.samples.find((s) => signature(s) === saved.anchor);
    if (!baseline) return;
    const latest = card.samples.find(
      (s) =>
        s.startsAt > baseline.startsAt &&
        ("game" in scope
          ? s.game === scope.game.id
          : s.startsAt >= stored.at) &&
        s.count?.seen,
    );
    const focus: Focus = {
      id: card.id,
      since: stored.at,
      baseline,
      ...(latest && { latest }),
    };
    return { focus, card };
  }
}

// Discovery limits must not silently cancel an explicit choice. When the
// original observation is no longer in the picker, recover only the signed
// baseline and the next comparable sample, never another scouting library.
function resolve(
  cards: Opportunity[],
  scope: Scope | undefined,
  stored: Stored | undefined,
  target: HoneGame | null,
  recall?: Recall,
) {
  const current = selected(cards, scope, stored);
  if (current || !scope || !stored?.selection || !recall) return current;
  const { decision } = JSON.parse(stored.selection) as {
    decision?: { source: string; metric: string; goalie: boolean };
  };
  if (!decision) return;
  const { source, metric, goalie } = decision;
  if (
    !isMetric(metric) ||
    (source !== "team" &&
      source !== "opponent" &&
      !(source === "personal" && "player" in scope))
  )
    return;
  const opponent = source === "opponent" ? target?.opponent : undefined;
  if (
    source === "opponent" &&
    (!opponent ||
      !target ||
      (target.kind !== "game" && target.kind !== "playoff"))
  )
    return;
  const finding = recall(source, metric, opponent);
  if (!finding) return;
  const recovered = selected(
    decisions(source, finding, opponent, source === "opponent" && goalie),
    scope,
    stored,
  );
  if (!recovered) return;
  const { card, focus } = recovered;
  const index = cards.findIndex((c) => c.id === card.id);
  const samples = new Map(
    (cards[index]?.samples ?? []).map((s) => [s.game, s]),
  );
  for (const s of [focus.baseline, focus.latest]) if (s) samples.set(s.game, s);
  card.samples = [...samples.values()].sort((a, b) => b.startsAt - a.startsAt);
  if (index < 0) cards.push(card);
  else cards[index] = card;
  return recovered;
}

function practiced(data: HoneData, card: Opportunity, since: number) {
  const { ice, away, start } = card.lesson;
  const activity = exerciseIds[away];
  const completed = (setup: typeof ice) =>
    data.practice.log.filter(
      (l) =>
        l.at > since &&
        l.drills.includes(setup.i) &&
        l.people === setup.count &&
        l.goalie === setup.net,
    ).length;
  return {
    ice: completed(ice),
    ...(start && { solo: completed(start) }),
    // Older logs were written only after the full routine. A saved sheet
    // can be partial, so require a checked set of this exact movement.
    away: (data.practice.strength?.log ?? []).filter(
      (entry) =>
        entry.at > since &&
        loggedSheet(entry)?.lines.some(
          (line) =>
            line.id === activity &&
            (entry.sheet === undefined ||
              line.sets.some((set) => set.order !== undefined)),
        ),
    ).length,
  };
}

function writable(a: CoachingActor, data: HoneData): Scope | undefined {
  if (
    !data.plus ||
    !data.hone ||
    a.readOnly ||
    a.admin ||
    a.review ||
    !a.personId ||
    data.practice.self?.id !== a.personId
  )
    return;
  return a.staff
    ? data.next && data.next.kind !== "practice"
      ? { game: data.next }
      : undefined
    : { player: a.personId };
}

export function learningState(
  sql: Sql,
  a: CoachingActor,
  data: HoneData,
  recall?: Recall,
): Learning | undefined {
  if (!data.plus || !data.hone || a.admin || a.review) return;
  const teamRow = loadTeam(sql, a.teamId, data.next);
  const prior = loadTeam(sql, a.teamId, data.last);
  const { row, roles } = personalChoices(sql, a);
  const position = trainingPosition(data, a.staff);
  const current =
    roles?.[position] ??
    (!data.practice.position && roles
      ? (roles.skater ?? roles.goalie)
      : undefined);
  const personalRow = roles
    ? current && row
      ? { ...current, revision: row.revision }
      : undefined
    : row;
  const keep = new Map<string, Set<string>>();
  for (const row of [teamRow, prior, personalRow]) {
    if (!row?.selection) continue;
    const { moment } = JSON.parse(row.selection) as {
      moment?: { source: string; id: string };
    };
    if (!moment) continue;
    const ids = keep.get(moment.source) ?? new Set<string>();
    ids.add(moment.id);
    keep.set(moment.source, ids);
  }
  const books = studyBooks(sql, data, new Set(keep.keys()));
  const cards = opportunities(data, a.staff, books, keep);
  const team = resolve(
    cards,
    data.next ? { game: data.next } : undefined,
    teamRow,
    data.next,
    recall,
  );
  const personal = resolve(
    cards,
    !a.staff && data.practice.self?.id === a.personId && a.personId
      ? { player: a.personId }
      : undefined,
    personalRow,
    data.next,
    recall,
  );
  if (personal)
    personal.focus.practice = practiced(
      data,
      personal.card,
      personal.focus.since,
    );
  const recap =
    data.last && prior?.selection
      ? resolve(
          [
            ...groupOptions(data, data.last),
            ...cards.filter(
              (c) => c.source === "play" || c.source === "highlight",
            ),
          ],
          { game: data.last },
          prior,
          data.last,
          recall,
        )
      : undefined;
  if (!cards.length && !recap) return;
  const scope = writable(a, data);
  const revision = (a.staff ? teamRow : row)?.revision ?? 0;
  const version = scope
    ? digest([
        a.guildId,
        a.teamId,
        a.userId,
        a.personId,
        binding(scope),
        position,
        revision,
        cards,
      ])
    : undefined;
  return {
    cards,
    version,
    personal: personal?.focus,
    team: team?.focus,
    recap,
  };
}

/** Same write for the authenticated Workshop operation and a private Discord
 * interaction. The caller just rebuilt the projection inside the transaction.
 * A player keeps a private cue; a C/A explicitly sets the upcoming game cue. */
export function applyFocus(
  sql: Sql,
  a: CoachingActor,
  data: HoneData,
  input: Record<string, unknown>,
) {
  const scope = writable(a, data);
  const learning = data.learning;
  if (
    !scope ||
    !learning?.version ||
    learning.version !== input.version ||
    data.team !== a.teamId ||
    !lineupSettings(sql, a.teamId).honePlusEnabled
  )
    throw new InputError("Focus changed. Open it again.");
  const item = learning.cards.find((c) => c.id === input.id);
  const baseline = item?.samples[0];
  if (
    input.id !== null &&
    (!item ||
      !baseline ||
      ("game" in scope && !canShareFocus(scope.game, item)))
  )
    throw new InputError("Choose a current example.");
  const selection =
    item && baseline
      ? JSON.stringify({
          choice: key(scope, item),
          anchor: signature(baseline),
          ...(item.key && {
            decision: {
              source: item.source,
              metric: item.key,
              goalie: item.role === "goalie",
            },
          }),
          ...(baseline.jump?.kind === "replay" && {
            moment: { source: baseline.jump.id, id: item.id },
          }),
        })
      : null;
  if ("game" in scope) {
    sql.exec(
      `INSERT INTO hone_game_focus(team_id,game_id,revision,selection,at) VALUES(?,?,1,?,?)
      ON CONFLICT(team_id,game_id) DO UPDATE SET revision=revision+1,selection=excluded.selection,at=excluded.at`,
      a.teamId,
      scope.game.id,
      selection,
      a.now,
    );
    sql.exec(
      "UPDATE games SET gameday_revision=gameday_revision+1 WHERE id=? AND team_id=?",
      scope.game.id,
      a.teamId,
    );
    sql.exec(
      "INSERT INTO team_audit(team_id,subject,actor_id,at,after) VALUES(?,?,?,?,?)",
      a.teamId,
      "film",
      a.userId,
      a.now * 1000,
      JSON.stringify([scope.game.id, item?.id ?? null]),
    );
  } else {
    sql.exec(
      `INSERT INTO hone_focus(team_id,owner,revision,selection,at) VALUES(?,?,1,?,?)
      ON CONFLICT(team_id,owner) DO UPDATE SET revision=revision+1,selection=excluded.selection,at=excluded.at`,
      a.teamId,
      a.userId,
      remember(sql, a, data, scope, item, selection),
      a.now,
    );
  }
}

// A focus changes the suggested session only. Never rewrite a saved or
// shared plan, or use a practice log as a player or lineup rating.
export function practiceOrder(data: HoneData, staff: boolean) {
  const current = data.practice.priorities;
  const guide = data.learning;
  if (!guide || !data.practice.self) return current;
  const role = trainingPosition(data, staff);
  const picked = [guide.personal, guide.team].flatMap((f) => {
    const card =
      f && guide.cards.find((c) => c.id === f.id && (staff || c.role === role));
    return card ? [card.lesson.ice.i] : [];
  });
  const sample = guide.cards.find((c) => c.role === role);
  return [
    ...new Set([
      ...picked,
      ...current,
      ...(sample ? [sample.lesson.ice.i] : []),
    ]),
  ];
}

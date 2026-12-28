import { parseColor } from "../../../packages/ui/src/color-value";
import { contrast } from "../../../packages/ui/src/palette";
import { storedJerseys } from "../../core/jerseys";
import { shirtColors, validColor } from "./replay-print";

type Sql = Pick<SqlStorage, "exec">;
type Print = { number: number; color: number };
type Match = Print & { personId: string };

// Apply the bins in vision/sweater.py to the configured primary, leaving
// the gaps between shades unassigned. The processor measures the actual
// sweater independently, including the distinction between the three blues.
export function shade(hex: string): (typeof shirtColors)[number] {
  const { hue: h, saturation, brightness } = parseColor(hex);
  const s = saturation / 100;
  const v = brightness / 100;
  if (s < 0.16) {
    if (v < 0.24) return "Black";
    if (v >= 0.345 && v <= 0.695) return "Gray";
    return v >= 0.79 ? "White" : "";
  }
  if (s < 0.2 || v <= 0.15 || v * s < 0.072) return "";
  if (h > 326 && h <= 346 && v < 0.56 && s > 0.46) return "Maroon";
  if (h > 346 || h < 16) {
    if (v < 0.55) return s > 0.43 ? "Maroon" : "";
    if (s < 0.54 && v > 0.83) return "Pink";
    return v > 0.61 && s > 0.53 ? "Red" : "";
  }
  if (h >= 19 && h < 35 && v > 0.54) return "Orange";
  if (h >= 37 && h <= 48 && v > 0.55) return "Gold";
  if (h >= 51 && h <= 65 && v > 0.74) return "Yellow";
  if (h >= 68 && h <= 91 && v > 0.66) return "Lime";
  if (h >= 94 && h < 157) return "Green";
  if (h >= 160 && h <= 191) return "Teal";
  if (h >= 194 && h <= 239) {
    if (v < 0.49) return h < 235 && s >= 0.29 ? "Navy" : "";
    if (v < 0.53) return "";
    if ((h <= 210 && v > 0.61 && s < 0.805) || (s < 0.48 && v > 0.82))
      return "Light blue";
    if (h >= 212 || s > 0.84 || v < 0.58) return "Blue";
  }
  if (h >= 244 && h <= 297) return "Purple";
  if (h >= 303 && h <= 343) {
    if (v < 0.56 && h > 325) return "Maroon";
    if (v > 0.68) return "Pink";
  }
  return "";
}

/** Where film's colors lie around the hue circle, each up to this hue. */
const hues = [
  [18, "Red"],
  [36, "Orange"],
  [50, "Gold"],
  [67, "Yellow"],
  [93, "Lime"],
  [159, "Green"],
  [193, "Teal"],
  [242, "Blue"],
  [300, "Purple"],
  [346, "Pink"],
  [360, "Red"],
] as const;

/** The nearest of film's colors, also for a sweater in a gap between them, such as silver: its wearer must be able to name it. */
function nearest(hex: string): (typeof shirtColors)[number] {
  const named = shade(hex);
  if (named) return named;
  const { hue, saturation: s, brightness: v } = parseColor(hex);
  if (s < 20 || v <= 15 || v * s < 720)
    return v < 30 ? "Black" : v < 79 ? "Gray" : "White";
  const name = hues.find(([to]) => hue <= to)?.[1] ?? "Red";
  if (name === "Blue" && v < 53) return "Navy";
  if ((name === "Red" || name === "Pink") && v < 56) return "Maroon";
  return name;
}

function primaries(sql: Sql) {
  const clubs = new Map<string, Set<number>>();
  for (const { id, jerseys } of sql.exec<{ id: string; jerseys: string }>(
    "SELECT id,jerseys FROM teams WHERE archived_at IS NULL AND jerseys IS NOT NULL",
  )) {
    const colors = storedJerseys(jerseys)?.jerseyColors;
    if (!colors) continue;
    const codes = [colors.home, colors.away]
      .map(({ primary }) => shirtColors.indexOf(shade(primary)))
      .filter(validColor);
    if (codes.length) clubs.set(id, new Set(codes));
  }
  return clubs;
}

/**
 * The team's two sweaters, tonight's first where the game says dark or light. `exact` is 0 where film has no such color,
 * `near` is its nearest one.
 */
function shirtPairs(sql: Sql, teamId: string, jersey: string | null) {
  const [row] = sql
    .exec<{ jerseys: string | null }>(
      "SELECT jerseys FROM teams WHERE id=?",
      teamId,
    )
    .toArray();
  const colors = storedJerseys(row?.jerseys)?.jerseyColors;
  if (!colors) return [];
  const pairs = [colors.home, colors.away].map(({ primary }) => ({
    exact: shirtColors.indexOf(shade(primary)),
    near: shirtColors.indexOf(nearest(primary)),
    // Grows with how light the sweater is.
    light: contrast(primary, "#000000"),
  }));
  if (jersey === "light") pairs.sort((a, b) => b.light - a.light);
  if (jersey === "dark") pairs.sort((a, b) => a.light - b.light);
  return pairs;
}

/**
 * The team's two sweater colors as a player names them, tonight's first where the game says dark or light. Empty when the
 * team has no colors.
 */
export function teamShirts(
  sql: Sql,
  teamId: string,
  jersey: string | null,
): number[] {
  return [...new Set(shirtPairs(sql, teamId, jersey).map((p) => p.near))];
}

/** Tonight's color; undefined where the game says neither dark nor light, or film has no such color. */
export function tonightShirt(sql: Sql, teamId: string, jersey: string | null) {
  if (jersey !== "light" && jersey !== "dark") return;
  const code = shirtPairs(sql, teamId, jersey)[0]?.exact;
  return validColor(code) ? code : undefined;
}

// Keep every current number as a competing claim, even without a linked
// account. Only the unique, confirmed view may name its owner. A registered
// profile needs both an explicit team and independent membership. It cannot
// supply a second number. Check the raw league field here, since an invalid
// nonempty number is not a blank even when omitted from the jersey views.
const claims = `WITH clubs AS (SELECT value team_id FROM json_each(?)),
  accounts AS MATERIALIZED (
    SELECT p.id,p.number,p.team_id,p.team_override,f.registered_at,f.roles
    FROM people p JOIN profiles f ON f.person_id=p.id
    LEFT JOIN members m ON m.id=f.discord_id
    WHERE p.merged_into IS NULL AND m.left_at IS NULL
  ), current_links AS (
    SELECT l.* FROM available_league_links l JOIN clubs USING(team_id)
    WHERE l.confirmed_at=(SELECT max(confirmed_at) FROM available_league_links
      WHERE team_id=l.team_id)
  ), bound AS (
    SELECT a.id,a.team_id,a.number,a.roles,count(r.player_ref) entries,
      max(l.conflict IS NOT NULL OR p.conflict IS NOT NULL OR coalesce(r.roster_number,'')<>'') blocked
    FROM accounts a JOIN clubs USING(team_id)
    LEFT JOIN current_links l ON l.team_id=a.team_id
    LEFT JOIN player_league_links p
      ON p.provider=l.provider AND p.league_ref=l.league_ref AND p.person_id=a.id
    LEFT JOIN league_roster r ON r.provider=l.provider AND r.league_ref=l.league_ref
      AND r.season_ref=l.season_ref AND r.league_team_ref=l.league_team_ref
      AND r.player_ref=p.player_ref AND r.removed_at IS NULL
    WHERE a.registered_at IS NOT NULL AND a.team_override=''
      AND (a.number GLOB '[0-9]' OR a.number GLOB '[0-9][0-9]')
    GROUP BY a.id
  ), roster AS MATERIALIZED (
    SELECT n.* FROM hone_roster_numbers n JOIN clubs USING(team_id)
  )
  SELECT r.team_id,r.number,a.id person FROM roster r
  LEFT JOIN hone_team_jerseys j USING(team_id,slot,number)
  LEFT JOIN accounts a ON a.id=j.person_id
  UNION ALL
  SELECT a.team_id,CAST(a.number AS INTEGER),a.id
  FROM bound a
  WHERE a.blocked=0 AND a.entries<=1 AND (
    a.entries=1
    OR EXISTS (SELECT 1 FROM team_players WHERE team_id=a.team_id AND person_id=a.id)
    OR EXISTS (SELECT 1 FROM team_roles t JOIN json_each(
      CASE WHEN json_valid(a.roles) THEN CASE WHEN json_type(a.roles)='array' THEN a.roles END END
    ) role ON role.type='text' AND role.value=t.role_id
      WHERE t.team_id=a.team_id AND t.conflict IS NULL))
  UNION ALL
  SELECT t.team_id,CAST(p.number AS INTEGER),NULL FROM team_players t JOIN clubs USING(team_id)
    JOIN people p ON p.id=t.person_id
    WHERE p.origin='manual' AND p.merged_into IS NULL
      AND (p.number GLOB '[0-9]' OR p.number GLOB '[0-9][0-9]')
      AND NOT EXISTS (SELECT 1 FROM profiles WHERE person_id=p.id)
      AND NOT EXISTS (SELECT 1 FROM roster WHERE team_id=t.team_id AND person_id=p.id)`;

/** Resolve only independently observed skater prints at publication. Neither
 * preferred position nor a Going response says who skated in this session. */
export function iceRoster(
  sql: Sql,
  teamId: string,
  prints: readonly Print[],
): Match[] {
  if (
    !teamId ||
    !prints.length ||
    sql
      .exec(
        "SELECT name FROM sqlite_schema WHERE type='view' AND name IN ('hone_team_jerseys','hone_roster_numbers')",
      )
      .toArray().length !== 2
  )
    return [];
  const clubs = primaries(sql);
  const team = clubs.get(teamId);
  if (!team) return [];

  const visible = new Map<number, number | null>();
  for (const { number, color } of prints) {
    if (
      !Number.isInteger(number) ||
      number < 0 ||
      number > 99 ||
      !team.has(color)
    )
      continue;
    const prior = visible.get(number);
    visible.set(number, prior === undefined || prior === color ? color : null);
  }
  if (!visible.size) return [];

  // Another active club can veto an identical print, never supply our player.
  const ids = [...clubs]
    .filter(([, colors]) => [...colors].some((c) => team.has(c)))
    .map(([id]) => id);
  const ours = new Map<number, Match>();
  const wearers = new Map<number, Set<string | null>>();
  for (const { team_id, number, person } of sql.exec<{
    team_id: string;
    number: number;
    person: string | null;
  }>(claims, JSON.stringify(ids))) {
    const color = visible.get(number);
    if (!color || !clubs.get(team_id)?.has(color)) continue;
    if (team_id === teamId && person)
      ours.set(number, { number, color, personId: person });
    const owners = wearers.get(number) ?? new Set<string | null>();
    owners.add(person);
    wearers.set(number, owners);
  }
  return [...ours.values()]
    .filter((row) => wearers.get(row.number)?.size === 1)
    .sort((a, b) => a.number - b.number);
}

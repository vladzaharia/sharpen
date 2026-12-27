import {
  counted,
  DUTY_NAMES,
  POSITION_NAMES,
  SUB_REQUEST_WORDS,
} from "../copy";
import { clock, dayLabel } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import { subWindows } from "../core/sub-window";
import {
  fact,
  type Part,
  pick,
  press,
  row,
  text,
  view,
} from "../discord/parts";
import { answerTo, idOf, subjectOf, under } from "../discord/views/private";
import { escapeMarkdown } from "../discord-layout";
import { privateReply } from "../discord-ui";
import { positionEmoji } from "../emojis";
import { InputError } from "../errors";
import { dutyPicture } from "../pictures/team";
import { type CardGame, GAME_SQL } from "./card";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import {
  DUTIES,
  type Duty,
  dutiesOn,
  dutyOptIns,
  dutyTurns,
  saveDutyOptIns,
  seasonOf,
} from "./duties";
import { standing } from "./game-discord";
import {
  playerPrefs,
  SUB_REQUEST_CHOICES,
  type SubRequests,
  savePlayerPrefs,
  setSubWindow,
} from "./player-prefs";
import { POSITIONS } from "./positions";
import { quietTimes } from "./posts";

/**
 * The player's own choices that the Player app's Settings also offers: the duties they are in the rotation for on
 * each team, who may ask them to sub and the positions they sub at. Both surfaces call `saveDutyOptIns` and
 * `savePlayerPrefs`, and read `dutyOptIns` and `playerPrefs`.
 */

type Seat = NonNullable<ReturnType<typeof standing>>;

const nowSeconds = () => Math.floor(Date.now() / 1000);

const refuse = (context: TeamContext, title: string) =>
  privateReply(title, refusalRows(context.dm));

/** The player's own seat; null when they have no profile. */
const seatOf = (context: TeamContext): Seat | null =>
  standing(context, context.actor) ?? null;

/** The teams the player is on, by name. */
const teamsOf = (context: TeamContext, seat: Seat) =>
  context.core.storage.sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .filter((team) => seat.who.rank(team.id));

/** "beer and pucks", from the duties' words. */
const listed = (words: readonly string[]) =>
  words.join(", ").replace(/, ([^,]*)$/, " and $1");

/** Teams in one message: Discord allows 40 components, and each team takes 3. */
const TEAMS_PER_PAGE = 8;

const cardGame = (sql: TeamContext["core"]["storage"]["sql"], gameId: string) =>
  sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).one();

/** The next duty the player has on a game, when they have one. */
const turn = (sql: TeamContext["core"]["storage"]["sql"], personId: string) =>
  sql
    .exec<{
      duty: Duty;
      game_id: string;
      team_id: string;
      starts_at: number;
      time_zone: string;
    }>(
      "SELECT d.duty, d.game_id, g.team_id, g.starts_at, g.time_zone FROM game_duties d JOIN games g ON g.id = d.game_id WHERE d.person_id = ? AND d.skipped = 0 AND g.status = 'scheduled' AND g.archived_at IS NULL AND g.starts_at > ? ORDER BY g.starts_at, d.duty LIMIT 1",
      personId,
      nowSeconds(),
    )
    .toArray()[0];

/**
 * One list per team on the page: the duties the team uses and any the player already holds, starting on the held
 * ones. `<page>:duties` turns the page.
 */
function dutiesView(context: TeamContext, seat: Seat, page = 0, done?: string) {
  const sql = context.core.storage.sql;
  const held = new Map<string, readonly Duty[]>(
    dutyOptIns(sql, seat.personId).map((one) => [one.teamId, one.duties]),
  );
  const teams = teamsOf(context, seat);
  const pages = Math.ceil(teams.length / TEAMS_PER_PAGE);
  const at = Math.min(Math.max(page, 0), Math.max(pages - 1, 0));
  const chosen = DUTIES.filter((duty) =>
    [...held.values()].some((duties) => duties.includes(duty)),
  ).map((duty) => DUTY_NAMES[duty].toLowerCase());
  const next = turn(sql, seat.personId);
  // The ticket says which duty and when; the words, how often.
  const times = next
    ? (dutyTurns(sql, next.team_id, {
        duty: next.duty,
        season: seasonOf(sql, next.game_id) ?? undefined,
      }).get(seat.personId)?.turns ?? 0)
    : 0;
  const picture =
    next &&
    dutyPicture(
      context.core,
      cardGame(sql, next.game_id),
      next.duty,
      seat.personId,
    );
  const to = (go: number, way: "newer" | "older") =>
    press(way, idOf(context, "duties", String(go)), {
      label: way === "newer" ? "Previous teams" : "More teams",
    });
  return view({
    ...(done && { done }),
    ...(picture && { picture }),
    body: [
      // In words too: a picture may not be drawn, or not be shown.
      ...(next
        ? [
            text(
              fact(
                "calendar",
                "Your turn",
                `${dayLabel(next.starts_at, nowSeconds(), next.time_zone)}, ${DUTY_NAMES[next.duty].toLowerCase()}`,
              ),
            ),
          ]
        : []),
      text(
        [
          chosen.length
            ? `### Your turns: ${listed(chosen)}`
            : "### No turns for you",
          next &&
            times > 0 &&
            `${DUTY_NAMES[next.duty]}: ${counted(times, "time")} this season`,
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      ...teams
        .slice(at * TEAMS_PER_PAGE, (at + 1) * TEAMS_PER_PAGE)
        .flatMap((team): Part[] => {
          const mine = held.get(team.id) ?? [];
          const used = dutiesOn(sql, team.id);
          const offered = DUTIES.filter(
            (duty) =>
              !used.length || used.includes(duty) || mine.includes(duty),
          );
          return [
            text(`**${escapeMarkdown(team.name)}**`),
            pick(
              idOf(context, "duties-save", team.id),
              "Nothing",
              offered.map((duty) => ({
                label: DUTY_NAMES[duty],
                value: duty,
                emoji: `duty_${duty}` as const,
                on: mine.includes(duty),
              })),
              undefined,
              true,
            ),
          ];
        }),
      ...(pages > 1
        ? [
            row(
              at === 0
                ? [to(at + 1, "older")]
                : at === pages - 1
                  ? [to(at - 1, "newer")]
                  : [to(at - 1, "newer"), to(at + 1, "older")],
            ),
          ]
        : []),
    ],
    ways: under(context, "everything"),
  });
}

/** `duties` opens the player's duty choices. */
function openDuties(context: TeamContext) {
  const seat = seatOf(context);
  if (!seat) return refuse(context, "Profile not found");
  if (!teamsOf(context, seat).length)
    return refuse(context, "Not on a team yet");
  const page = Number(subjectOf(context));
  return answerTo(
    context,
    dutiesView(context, seat, Number.isInteger(page) ? page : 0),
  );
}

/** `<teamId>:duties-save`: replaces the duties the player is in the rotation for on that team. */
function saveDuties(context: TeamContext) {
  const { core, i } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const seat = seatOf(context);
    if (!seat) return refuse(context, "Profile not found");
    const teamId = subjectOf(context);
    if (!seat.who.rank(teamId)) return refuse(context, "Not on this team");
    try {
      saveDutyOptIns(
        core.storage.sql,
        seat.personId,
        teamId,
        (i.data?.values ?? []) as Duty[],
        nowSeconds(),
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return refuse(context, error.message.replace(/\.$/, ""));
    }
    const page = Math.floor(
      teamsOf(context, seat).findIndex((t) => t.id === teamId) / TEAMS_PER_PAGE,
    );
    return answerTo(context, dutiesView(context, seat, page, "Duties saved"));
  });
}

const ASKERS: Record<SubRequests, { say: string; label: string }> = {
  any: {
    say: "Captains on this server may ask you to sub",
    label: "Captains on this server may ask",
  },
  teams: {
    say: "Captains of your teams may ask you to sub",
    label: "Captains of your teams may ask",
  },
  off: { say: "Nobody asks you to sub", label: "Nobody may ask" },
};
const ASKER_NOTES: Record<SubRequests, string> = {
  any: "Also for clubs you do not play for",
  teams: SUB_REQUEST_WORDS.teams,
  off: "You get no requests",
};

/** Who may ask, where the player subs and until when they are free; each list starts on what is saved. */
function subView(context: TeamContext, seat: Seat, done?: string) {
  const now = nowSeconds();
  const prefs = playerPrefs(context.core.storage.sql, seat.personId, now);
  const zone = quietTimes(context.core)?.timeZone;
  const until = prefs.subAvailableUntil;
  const at = prefs.subPositions
    .map((position) =>
      POSITION_NAMES[position as keyof typeof POSITION_NAMES].toLowerCase(),
    )
    .join(" or ");
  const on = prefs.subRequests !== "off";
  return view({
    ...(done && { done }),
    body: [
      text(
        [
          `### ${ASKERS[prefs.subRequests].say}`,
          on && fact("positions", "For", at || "any position"),
          on &&
            until &&
            fact(
              "clock",
              "Free",
              `before ${clock(until, zone ?? undefined, "context")}. Those Captains see it`,
            ),
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      pick(
        idOf(context, "sub-who"),
        "Who may ask",
        SUB_REQUEST_CHOICES.toReversed().map((choice) => ({
          label: ASKERS[choice].label,
          value: choice,
          note: ASKER_NOTES[choice],
        })),
        prefs.subRequests,
      ),
      pick(
        idOf(context, "sub-at"),
        "Any position",
        POSITIONS.map((position) => ({
          label: POSITION_NAMES[position],
          value: position,
          emoji: positionEmoji(position),
          on: prefs.subPositions.includes(position),
        })),
        undefined,
        true,
      ),
      ...(on && zone
        ? [
            pick(
              idOf(context, "sub-until", String(prefs.subVersion ?? 0)),
              "Free",
              [
                ...subWindows(now, zone, until).map((choice) => ({
                  label: `Free before ${choice.label.replace(/ [A-Z]{2,5}$/, "")}`,
                  value: String(choice.until),
                  note: "Those Captains see it",
                })),
                ...(until
                  ? [
                      {
                        label: "Tell nobody",
                        value: "off",
                        note: "Captains do not see when you are free",
                      },
                    ]
                  : []),
              ],
              until ? String(until) : undefined,
            ),
          ]
        : []),
    ],
    ways: under(context, "everything"),
  });
}

/** `sub-prefs` opens who may ask the player to sub. */
function openSubPrefs(context: TeamContext) {
  const seat = seatOf(context);
  if (!seat) return refuse(context, "Profile not found");
  return answerTo(context, subView(context, seat));
}

/** A choice from one of the lists, saved once for each press, then shown as it now stands. */
const saveSub =
  (change: (context: TeamContext, seat: Seat, values: string[]) => void) =>
  (context: TeamContext) => {
    const { core, i } = context;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const seat = seatOf(context);
      if (!seat) return refuse(context, "Profile not found");
      try {
        change(context, seat, i.data?.values ?? []);
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return refuse(context, error.message.replace(/\.$/, ""));
      }
      return answerTo(context, subView(context, seat, "Sub requests saved"));
    });
  };

export const PREFS_HANDLERS: Partial<Record<string, TeamHandler>> = {
  duties: openDuties,
  "duties-save": saveDuties,
  "sub-prefs": openSubPrefs,
  "sub-who": saveSub((context, seat, [value]) => {
    savePlayerPrefs(context.core.storage.sql, seat.personId, {
      subRequests: value as SubRequests,
    });
  }),
  "sub-at": saveSub((context, seat, values) => {
    savePlayerPrefs(context.core.storage.sql, seat.personId, {
      // The web keeps them in position order; so does this.
      subPositions: values.toSorted(
        (a, b) => POSITIONS.indexOf(a as never) - POSITIONS.indexOf(b as never),
      ),
    });
  }),
  "sub-until": saveSub((context, seat, values) => {
    const value = values.length === 1 ? values[0] : undefined;
    setSubWindow(context.core.storage.sql, seat.personId, nowSeconds(), {
      until: value === "off" ? null : Number(value),
      expectedVersion: Number(subjectOf(context)),
    });
  }),
};
